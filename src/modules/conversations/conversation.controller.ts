import { NextFunction, Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { ApiError, ApiResponse } from "../../utils";
import ConversationService from "./conversation.service";
import type {
    TConversationIdParams,
    TCreateConversationBody,
    TGetMessagesQuery,
    TSendMessageBody,
} from "./conversation.types";

class ConversationController {
    private readonly conversationService: ConversationService;

    constructor(conversationService: ConversationService) {
        this.conversationService = conversationService;
    }

    createOrGetConversation = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const currentUserId = req.user?.id;
            if (!currentUserId) {
                throw new ApiError(StatusCodes.UNAUTHORIZED, "User not authenticated");
            }

            const { userId } = req.body as TCreateConversationBody;
            const { conversation, created } =
                await this.conversationService.createOrGetConversation(currentUserId, userId);

            return ApiResponse.success(
                res,
                created ? StatusCodes.CREATED : StatusCodes.OK,
                created ? "Conversation created successfully" : "Conversation retrieved successfully",
                { conversation }
            );
        } catch (error) {
            return next(error);
        }
    };

    getUserConversations = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const currentUserId = req.user?.id;
            if (!currentUserId) {
                throw new ApiError(StatusCodes.UNAUTHORIZED, "User not authenticated");
            }

            const conversations = await this.conversationService.getUserConversations(currentUserId);
            return ApiResponse.success(
                res,
                StatusCodes.OK,
                "Conversations fetched successfully",
                { conversations }
            );
        } catch (error) {
            return next(error);
        }
    };

    getMessages = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const currentUserId = req.user?.id;
            if (!currentUserId) {
                throw new ApiError(StatusCodes.UNAUTHORIZED, "User not authenticated");
            }

            const { id } = req.validatedParams as TConversationIdParams;
            const query = req.validatedQuery as TGetMessagesQuery;

            const result = await this.conversationService.getMessages(id, currentUserId, query);
            return ApiResponse.success(res, StatusCodes.OK, "Messages fetched successfully", result);
        } catch (error) {
            return next(error);
        }
    };

    sendMessage = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const currentUserId = req.user?.id;
            if (!currentUserId) {
                throw new ApiError(StatusCodes.UNAUTHORIZED, "User not authenticated");
            }

            const { id } = req.validatedParams as TConversationIdParams;
            const { text } = req.body as TSendMessageBody;

            const message = await this.conversationService.sendMessage(id, currentUserId, text);
            return ApiResponse.success(res, StatusCodes.CREATED, "Message sent successfully", {
                message,
            });
        } catch (error) {
            return next(error);
        }
    };
}

export default ConversationController;
