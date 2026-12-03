import ConversationController from "./conversation.controller";
import ConversationService from "./conversation.service";

const conversationService = new ConversationService();
const conversationController = new ConversationController(conversationService);

export { conversationController, conversationService };
