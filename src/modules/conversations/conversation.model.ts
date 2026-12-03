import mongoose, { Document } from "mongoose";

export interface IConversation extends Document {
    participants: mongoose.Types.ObjectId[];
    participantsKey: string;
    lastMessage: mongoose.Types.ObjectId | null;
    lastMessageAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

export function buildParticipantsPair(
    userIdA: string,
    userIdB: string
): { participantIds: [string, string]; participantsKey: string } {
    const normalizedA = userIdA.trim().toLowerCase();
    const normalizedB = userIdB.trim().toLowerCase();

    if (
        !mongoose.Types.ObjectId.isValid(normalizedA) ||
        !mongoose.Types.ObjectId.isValid(normalizedB)
    ) {
        throw new Error("Invalid participant ObjectId");
    }

    if (normalizedA === normalizedB) {
        throw new Error("Conversation participants must be distinct");
    }

    const sorted: [string, string] =
        normalizedA < normalizedB ? [normalizedA, normalizedB] : [normalizedB, normalizedA];

    return {
        participantIds: sorted,
        participantsKey: `${sorted[0]}:${sorted[1]}`,
    };
}

const conversationSchema = new mongoose.Schema<IConversation>(
    {
        participants: {
            type: [
                {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "User",
                    required: true,
                },
            ],
            required: true,
            validate: {
                validator: (participants: mongoose.Types.ObjectId[]) => {
                    if (participants.length !== 2) {
                        return false;
                    }
                    const [first, second] = participants;
                    return Boolean(first && second && first.toString() !== second.toString());
                },
                message: "A private conversation must contain exactly two distinct participants",
            },
        },
        participantsKey: {
            type: String,
            required: true,
            trim: true,
        },
        lastMessage: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Message",
            default: null,
        },
        lastMessageAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
        versionKey: false,
    }
);

conversationSchema.index({ participantsKey: 1 }, { unique: true });
conversationSchema.index({ participants: 1, lastMessageAt: -1, updatedAt: -1 });

const ConversationModel = mongoose.model<IConversation>("Conversation", conversationSchema);

export { ConversationModel };
export default ConversationModel;
