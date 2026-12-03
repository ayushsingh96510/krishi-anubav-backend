import express from "express";
import {
    authenticate,
    paramsValidate,
    queryValidate,
    schemaValidate,
} from "../../middlewares";
import { conversationController } from "./conversation.module";
import {
    conversationIdParamsSchema,
    createConversationBodySchema,
    getMessagesQuerySchema,
    sendMessageBodySchema,
} from "./conversation.validation";

const router = express.Router();

router.post(
    "/",
    authenticate,
    schemaValidate(createConversationBodySchema),
    conversationController.createOrGetConversation
);

router.get("/", authenticate, conversationController.getUserConversations);

router.get(
    "/:id/messages",
    authenticate,
    paramsValidate(conversationIdParamsSchema),
    queryValidate(getMessagesQuerySchema),
    conversationController.getMessages
);

router.post(
    "/:id/messages",
    authenticate,
    paramsValidate(conversationIdParamsSchema),
    schemaValidate(sendMessageBodySchema),
    conversationController.sendMessage
);

export default router;
