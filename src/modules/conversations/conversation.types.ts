export interface TConversationParticipantDTO {
    id: string;
    fullName: string | null;
    username: string | null;
    avatar: string | null;
    occupation: string | null;
}

export interface TMessageDTO {
    id: string;
    conversationId: string;
    senderId: string;
    text: string;
    readAt: string | null;
    createdAt: string;
}

export interface TConversationDTO {
    id: string;
    participants: string[];
    participant: TConversationParticipantDTO;
    lastMessage: TMessageDTO | null;
    lastMessageAt: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface TCreateConversationResult {
    conversation: TConversationDTO;
    created: boolean;
}

export interface TMessagesPageDTO {
    messages: TMessageDTO[];
    nextCursor: string | null;
    hasMore: boolean;
}

export interface TCreateConversationBody {
    userId: string;
}

export interface TConversationIdParams {
    id: string;
}

export interface TGetMessagesQuery {
    cursor: string | null;
    limit: number;
}

export interface TSendMessageBody {
    text: string;
}
