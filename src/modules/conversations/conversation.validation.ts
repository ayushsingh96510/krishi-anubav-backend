import mongoose from "mongoose";
import z from "zod";

const CURSOR_PATTERN = /^(\d+)_([a-fA-F0-9]{24})$/;

const objectIdSchema = z
    .string()
    .trim()
    .refine((val) => mongoose.Types.ObjectId.isValid(val), {
        message: "Invalid ID format",
    });

export function parseMessageCursor(
    cursor: string
): { createdAt: Date; id: mongoose.Types.ObjectId } | null {
    const match = CURSOR_PATTERN.exec(cursor);
    if (!match) {
        return null;
    }

    const timestampMs = Number(match[1]);
    const idStr = match[2];
    if (
        !Number.isSafeInteger(timestampMs) ||
        timestampMs < 0 ||
        !idStr ||
        !mongoose.Types.ObjectId.isValid(idStr)
    ) {
        return null;
    }

    const createdAt = new Date(timestampMs);
    if (Number.isNaN(createdAt.getTime())) {
        return null;
    }

    return {
        createdAt,
        id: new mongoose.Types.ObjectId(idStr),
    };
}

export function encodeMessageCursor(createdAt: Date, id: mongoose.Types.ObjectId | string): string {
    return `${createdAt.getTime()}_${id.toString()}`;
}

const createConversationBodySchema = z.object({
    userId: objectIdSchema,
});

const conversationIdParamsSchema = z.object({
    id: objectIdSchema,
});

const getMessagesQuerySchema = z.object({
    cursor: z
        .preprocess(
            (val) => (val === "" ? null : val),
            z
                .string()
                .trim()
                .refine((val) => parseMessageCursor(val) !== null, {
                    message: "Invalid cursor format",
                })
                .nullable()
        )
        .default(null),
    limit: z.coerce
        .number()
        .int("Limit must be an integer")
        .min(1, "Limit must be at least 1")
        .max(50, "Limit cannot exceed 50")
        .default(30),
});

const sendMessageBodySchema = z.object({
    text: z
        .string({ error: "Message text is required" })
        .trim()
        .min(1, "Message cannot be empty")
        .max(2000, "Message cannot exceed 2000 characters"),
});

export {
    createConversationBodySchema,
    conversationIdParamsSchema,
    getMessagesQuerySchema,
    sendMessageBodySchema,
};
