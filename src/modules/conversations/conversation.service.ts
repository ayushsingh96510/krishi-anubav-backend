import mongoose from "mongoose";
import { StatusCodes } from "http-status-codes";
import { ApiError } from "../../utils";
import { disconnectUserSockets, emitToUser } from "../../shared/socket";
import { UserModel } from "../user";
import { USER_ROLE, USER_STATUS, type TUserRole, type TUserStatus } from "../user/user.types";
import ConversationModel, { buildParticipantsPair } from "./conversation.model";
import MessageModel from "./message.model";
import { encodeMessageCursor, parseMessageCursor } from "./conversation.validation";
import type {
    TConversationDTO,
    TConversationParticipantDTO,
    TCreateConversationResult,
    TGetMessagesQuery,
    TMessageDTO,
    TMessagesPageDTO,
} from "./conversation.types";

const USER_MESSAGING_PROJECTION = {
    _id: 1,
    fullName: 1,
    username: 1,
    avatar: 1,
    occupation: 1,
    role: 1,
    status: 1,
    isProfileCompleted: 1,
    isPhoneVerified: 1,
} as const;

interface MessagingUserRecord {
    _id: mongoose.Types.ObjectId;
    fullName?: string | null;
    username?: string | null;
    avatar?: string | null;
    occupation?: string | null;
    role: TUserRole;
    status: TUserStatus;
    isProfileCompleted?: boolean;
    isPhoneVerified: boolean;
}

interface LeanConversationRecord {
    _id: mongoose.Types.ObjectId;
    participants: mongoose.Types.ObjectId[];
    participantsKey: string;
    lastMessage: mongoose.Types.ObjectId | null;
    lastMessageAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

interface LeanMessageRecord {
    _id: mongoose.Types.ObjectId;
    conversationId: mongoose.Types.ObjectId;
    senderId: mongoose.Types.ObjectId;
    text: string;
    readAt: Date | null;
    createdAt: Date;
}

type ParticipantRoleContext = "sender" | "recipient" | "user";

function isDuplicateKeyError(error: unknown): boolean {
    if (!error || typeof error !== "object") {
        return false;
    }
    const errObj = error as { code?: unknown; cause?: { code?: unknown } };
    return errObj.code === 11000 || errObj.cause?.code === 11000;
}

function formatParticipant(
    user: MessagingUserRecord | undefined,
    fallbackId: string
): TConversationParticipantDTO {
    return {
        id: user?._id.toString() ?? fallbackId,
        fullName: user?.fullName ?? null,
        username: user?.username ?? null,
        avatar: user?.avatar ?? null,
        occupation: user?.occupation ?? null,
    };
}

function formatMessage(msg: LeanMessageRecord): TMessageDTO {
    return {
        id: msg._id.toString(),
        conversationId: msg.conversationId.toString(),
        senderId: msg.senderId.toString(),
        text: msg.text,
        readAt: msg.readAt ? msg.readAt.toISOString() : null,
        createdAt: msg.createdAt.toISOString(),
    };
}

function ensureEligibleMessagingUser(
    user: MessagingUserRecord | null,
    context: ParticipantRoleContext
): MessagingUserRecord {
    if (!user) {
        if (context === "recipient") {
            throw new ApiError(StatusCodes.NOT_FOUND, "Recipient user not found");
        }
        throw new ApiError(StatusCodes.UNAUTHORIZED, "User not found");
    }

    if (user.status !== USER_STATUS.ACTIVE) {
        disconnectUserSockets(user._id.toString());
        throw new ApiError(
            StatusCodes.FORBIDDEN,
            context === "recipient"
                ? "Recipient account is not active."
                : "Your account is not active."
        );
    }

    if (user.role !== USER_ROLE.USER) {
        throw new ApiError(
            StatusCodes.FORBIDDEN,
            context === "recipient"
                ? "Messaging is only available between community user accounts."
                : "Only community user accounts can participate in messaging."
        );
    }

    if (user.isPhoneVerified !== true) {
        throw new ApiError(
            StatusCodes.FORBIDDEN,
            context === "recipient"
                ? "Recipient phone number is not verified for messaging."
                : "Phone verification is required to participate in messaging."
        );
    }

    if (user.isProfileCompleted !== true) {
        throw new ApiError(
            StatusCodes.FORBIDDEN,
            context === "recipient"
                ? "Recipient has not completed their profile yet."
                : "Please complete your profile before messaging."
        );
    }

    return user;
}

class ConversationService {
    private fetchMessagingUser = async (userId: string): Promise<MessagingUserRecord | null> => {
        return UserModel.findById(userId, USER_MESSAGING_PROJECTION).lean<MessagingUserRecord | null>();
    };

    private fetchEligibleMessagingUser = async (
        userId: string,
        context: ParticipantRoleContext
    ): Promise<MessagingUserRecord> => {
        const user = await this.fetchMessagingUser(userId);
        return ensureEligibleMessagingUser(user, context);
    };

    private getConversationForParticipant = async (
        conversationId: string,
        userId: string
    ): Promise<LeanConversationRecord> => {
        const conversation = await ConversationModel.findById(
            conversationId
        ).lean<LeanConversationRecord | null>();

        if (!conversation) {
            throw new ApiError(StatusCodes.NOT_FOUND, "Conversation not found");
        }

        const isParticipant = conversation.participants.some(
            (participantId) => participantId.toString() === userId
        );

        if (!isParticipant) {
            throw new ApiError(
                StatusCodes.FORBIDDEN,
                "You are not a participant in this conversation"
            );
        }

        return conversation;
    };

    private buildConversationDTO = (
        conversation: LeanConversationRecord,
        currentUserId: string,
        usersById: Map<string, MessagingUserRecord>,
        messagesById: Map<string, LeanMessageRecord>
    ): TConversationDTO => {
        const participantIds = conversation.participants.map((id) => id.toString());
        const peerId = participantIds.find((id) => id !== currentUserId) ?? "";
        const peerUser = usersById.get(peerId);
        const lastMessageDoc = conversation.lastMessage
            ? messagesById.get(conversation.lastMessage.toString())
            : undefined;

        return {
            id: conversation._id.toString(),
            participants: participantIds,
            participant: formatParticipant(peerUser, peerId),
            lastMessage: lastMessageDoc ? formatMessage(lastMessageDoc) : null,
            lastMessageAt: conversation.lastMessageAt
                ? conversation.lastMessageAt.toISOString()
                : null,
            createdAt: conversation.createdAt.toISOString(),
            updatedAt: conversation.updatedAt.toISOString(),
        };
    };

    private hydrateConversations = async (
        conversations: LeanConversationRecord[],
        currentUserId: string
    ): Promise<TConversationDTO[]> => {
        if (conversations.length === 0) {
            return [];
        }

        const peerIdSet = new Set<string>();
        const lastMessageIdSet = new Set<string>();

        for (const conversation of conversations) {
            for (const participantId of conversation.participants) {
                const idStr = participantId.toString();
                if (idStr !== currentUserId) {
                    peerIdSet.add(idStr);
                }
            }
            if (conversation.lastMessage) {
                lastMessageIdSet.add(conversation.lastMessage.toString());
            }
        }

        const peerObjectIds = Array.from(peerIdSet).map((id) => new mongoose.Types.ObjectId(id));
        const messageObjectIds = Array.from(lastMessageIdSet).map(
            (id) => new mongoose.Types.ObjectId(id)
        );

        const [users, lastMessages] = await Promise.all([
            peerObjectIds.length > 0
                ? UserModel.find(
                      { _id: { $in: peerObjectIds } },
                      USER_MESSAGING_PROJECTION
                  ).lean<MessagingUserRecord[]>()
                : Promise.resolve<MessagingUserRecord[]>([]),
            messageObjectIds.length > 0
                ? MessageModel.find({ _id: { $in: messageObjectIds } }).lean<LeanMessageRecord[]>()
                : Promise.resolve<LeanMessageRecord[]>([]),
        ]);

        const usersById = new Map(users.map((user) => [user._id.toString(), user]));
        const messagesById = new Map(lastMessages.map((msg) => [msg._id.toString(), msg]));

        return conversations.map((conversation) =>
            this.buildConversationDTO(conversation, currentUserId, usersById, messagesById)
        );
    };

    private formatSingleConversation = async (
        conversation: LeanConversationRecord,
        currentUserId: string
    ): Promise<TConversationDTO> => {
        const [hydrated] = await this.hydrateConversations([conversation], currentUserId);
        if (!hydrated) {
            throw new ApiError(StatusCodes.INTERNAL_SERVER_ERROR, "Failed to format conversation");
        }
        return hydrated;
    };

    createOrGetConversation = async (
        currentUserId: string,
        recipientId: string
    ): Promise<TCreateConversationResult> => {
        const normalizedCurrentId = currentUserId.trim().toLowerCase();
        const normalizedRecipientId = recipientId.trim().toLowerCase();

        if (normalizedCurrentId === normalizedRecipientId) {
            throw new ApiError(
                StatusCodes.BAD_REQUEST,
                "You cannot start a conversation with yourself"
            );
        }

        const [senderDoc, recipientDoc] = await Promise.all([
            this.fetchMessagingUser(normalizedCurrentId),
            this.fetchMessagingUser(normalizedRecipientId),
        ]);

        ensureEligibleMessagingUser(senderDoc, "sender");
        const recipient = ensureEligibleMessagingUser(recipientDoc, "recipient");

        const { participantIds, participantsKey } = buildParticipantsPair(
            normalizedCurrentId,
            normalizedRecipientId
        );

        const existing = await ConversationModel.findOne({
            participantsKey,
        }).lean<LeanConversationRecord | null>();

        if (existing) {
            return {
                conversation: await this.formatSingleConversation(existing, normalizedCurrentId),
                created: false,
            };
        }

        try {
            const createdDoc = await ConversationModel.create({
                participants: participantIds.map((id) => new mongoose.Types.ObjectId(id)),
                participantsKey,
                lastMessage: null,
                lastMessageAt: null,
            });

            const conversation: LeanConversationRecord = {
                _id: createdDoc._id as mongoose.Types.ObjectId,
                participants: createdDoc.participants,
                participantsKey: createdDoc.participantsKey,
                lastMessage: createdDoc.lastMessage,
                lastMessageAt: createdDoc.lastMessageAt,
                createdAt: createdDoc.createdAt,
                updatedAt: createdDoc.updatedAt,
            };

            const usersById = new Map<string, MessagingUserRecord>([
                [recipient._id.toString(), recipient],
            ]);

            return {
                conversation: this.buildConversationDTO(
                    conversation,
                    normalizedCurrentId,
                    usersById,
                    new Map()
                ),
                created: true,
            };
        } catch (error: unknown) {
            if (isDuplicateKeyError(error)) {
                const winner = await ConversationModel.findOne({
                    participantsKey,
                }).lean<LeanConversationRecord | null>();

                if (winner) {
                    return {
                        conversation: await this.formatSingleConversation(
                            winner,
                            normalizedCurrentId
                        ),
                        created: false,
                    };
                }
            }
            throw error;
        }
    };

    getUserConversations = async (currentUserId: string): Promise<TConversationDTO[]> => {
        const normalizedUserId = currentUserId.trim().toLowerCase();
        await this.fetchEligibleMessagingUser(normalizedUserId, "user");

        const conversations = await ConversationModel.find({
            participants: new mongoose.Types.ObjectId(normalizedUserId),
        })
            .sort({ lastMessageAt: -1, updatedAt: -1 })
            .lean<LeanConversationRecord[]>();

        return this.hydrateConversations(conversations, normalizedUserId);
    };

    getMessages = async (
        conversationId: string,
        currentUserId: string,
        query: TGetMessagesQuery
    ): Promise<TMessagesPageDTO> => {
        const normalizedUserId = currentUserId.trim().toLowerCase();
        await this.fetchEligibleMessagingUser(normalizedUserId, "user");

        const conversation = await this.getConversationForParticipant(
            conversationId,
            normalizedUserId
        );

        const filter: Record<string, unknown> = {
            conversationId: conversation._id,
        };

        if (query.cursor) {
            const parsedCursor = parseMessageCursor(query.cursor);
            if (!parsedCursor) {
                throw new ApiError(StatusCodes.BAD_REQUEST, "Invalid cursor format");
            }
            filter.$or = [
                { createdAt: { $lt: parsedCursor.createdAt } },
                {
                    createdAt: parsedCursor.createdAt,
                    _id: { $lt: parsedCursor.id },
                },
            ];
        }

        const limit = query.limit;
        const rawMessages = await MessageModel.find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit + 1)
            .lean<LeanMessageRecord[]>();

        const hasMore = rawMessages.length > limit;
        const pageDesc = hasMore ? rawMessages.slice(0, limit) : rawMessages;
        const oldestInPage = pageDesc[pageDesc.length - 1];
        const nextCursor =
            hasMore && oldestInPage
                ? encodeMessageCursor(oldestInPage.createdAt, oldestInPage._id)
                : null;

        const messages = pageDesc.reverse().map(formatMessage);

        return {
            messages,
            nextCursor,
            hasMore,
        };
    };

    sendMessage = async (
        conversationId: string,
        currentUserId: string,
        text: string
    ): Promise<TMessageDTO> => {
        const normalizedSenderId = currentUserId.trim().toLowerCase();
        await this.fetchEligibleMessagingUser(normalizedSenderId, "sender");

        const conversation = await this.getConversationForParticipant(
            conversationId,
            normalizedSenderId
        );

        const recipientObjectId = conversation.participants.find(
            (participantId) => participantId.toString() !== normalizedSenderId
        );

        if (!recipientObjectId) {
            throw new ApiError(
                StatusCodes.INTERNAL_SERVER_ERROR,
                "Invalid conversation participants"
            );
        }

        const recipientId = recipientObjectId.toString();
        // Recheck recipient eligibility immediately prior to persisting and delivering.
        await this.fetchEligibleMessagingUser(recipientId, "recipient");

        const createdMessage = await MessageModel.create({
            conversationId: conversation._id,
            senderId: new mongoose.Types.ObjectId(normalizedSenderId),
            text,
            readAt: null,
        });

        await ConversationModel.updateOne(
            {
                _id: conversation._id,
                $or: [
                    { lastMessageAt: null },
                    { lastMessageAt: { $lte: createdMessage.createdAt } },
                ],
            },
            {
                $set: {
                    lastMessage: createdMessage._id,
                    lastMessageAt: createdMessage.createdAt,
                },
            }
        );

        const messageDto = formatMessage({
            _id: createdMessage._id as mongoose.Types.ObjectId,
            conversationId: createdMessage.conversationId,
            senderId: createdMessage.senderId,
            text: createdMessage.text,
            readAt: createdMessage.readAt,
            createdAt: createdMessage.createdAt,
        });

        const socketPayload = {
            conversationId: messageDto.conversationId,
            message: messageDto,
        };

        emitToUser(recipientId, "message:new", socketPayload);
        emitToUser(normalizedSenderId, "message:new", socketPayload);

        return messageDto;
    };
}

export default ConversationService;
