import type { Server as HttpServer } from "http";
import { Server, type Socket } from "socket.io";
import { StatusCodes } from "http-status-codes";
import { logger } from "../../config";
import { verifyAccessToken } from "../../middlewares";
import { ApiError } from "../../utils";

export interface SocketNewMessagePayload {
    conversationId: string;
    message: {
        id: string;
        conversationId: string;
        senderId: string;
        text: string;
        readAt: string | null;
        createdAt: string;
    };
}

export interface ServerToClientEvents {
    "message:new": (payload: SocketNewMessagePayload) => void;
}

export interface ClientToServerEvents {}

export interface InterServerEvents {}

export interface SocketData {
    userId: string;
    role: string;
}

export type TypedSocketServer = Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
>;

type SocketAuthErrorCode = "TOKEN_EXPIRED" | "ACCOUNT_INACTIVE" | "UNAUTHORIZED";

let ioInstance: TypedSocketServer | null = null;

export function getUserRoom(userId: string): string {
    return `user:${userId}`;
}

function extractSocketToken(socket: Socket): string | null {
    const authToken = socket.handshake.auth?.token;
    if (typeof authToken === "string" && authToken.trim()) {
        return authToken.startsWith("Bearer ") ? authToken.slice(7).trim() : authToken.trim();
    }

    const authHeader = socket.handshake.headers?.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        return token || null;
    }

    return null;
}

function createSocketAuthError(message: string, code: SocketAuthErrorCode): Error {
    const err = new Error(message) as Error & { data?: { code: SocketAuthErrorCode } };
    err.data = { code };
    return err;
}

function mapAuthErrorCode(error: unknown): SocketAuthErrorCode {
    if (error instanceof ApiError) {
        if (error.statusCode === StatusCodes.FORBIDDEN) {
            return "ACCOUNT_INACTIVE";
        }
        if (error.message === "Access token has expired") {
            return "TOKEN_EXPIRED";
        }
    }
    return "UNAUTHORIZED";
}

function parseCorsOrigins(): string[] | "*" {
    const raw = process.env.CORS_ORIGIN?.trim();
    if (!raw) {
        return "*";
    }
    const origins = raw.split(",").map((item) => item.trim()).filter(Boolean);
    return origins.length > 0 ? origins : "*";
}

/**
 * Attaches a single authenticated Socket.IO server instance to the existing Node HTTP server.
 */
export function initSocketServer(httpServer: HttpServer): TypedSocketServer {
    if (ioInstance) {
        return ioInstance;
    }

    const io: TypedSocketServer = new Server(httpServer, {
        cors: {
            origin: parseCorsOrigins(),
            methods: ["GET", "POST"],
            credentials: true,
        },
    });

    io.use(async (socket, next) => {
        try {
            const token = extractSocketToken(socket);
            if (!token) {
                return next(createSocketAuthError("Authorization token is required", "UNAUTHORIZED"));
            }

            const authenticatedUser = await verifyAccessToken(token);
            socket.data.userId = authenticatedUser.id;
            socket.data.role = authenticatedUser.role;
            return next();
        } catch (error: unknown) {
            const code = mapAuthErrorCode(error);
            const message = error instanceof Error ? error.message : "Unauthorized";
            logger.warn(`Socket authentication failed (${code}): ${message}`);
            return next(createSocketAuthError(message, code));
        }
    });

    io.on("connection", async (socket) => {
        const userId = socket.data.userId;
        if (!userId) {
            socket.disconnect(true);
            return;
        }

        const userRoom = getUserRoom(userId);
        await socket.join(userRoom);
        logger.info(`Socket connected: ${socket.id} joined ${userRoom}`);

        // Prevent clients from bypassing REST authorization/validation via direct Socket.IO events.
        socket.use(([eventName], next) => {
            logger.warn(
                `Blocked client socket event "${eventName}" from ${socket.id} (${userRoom})`
            );
            return next(new Error("Client socket events are not allowed; use REST APIs"));
        });

        socket.on("error", (error) => {
            logger.warn(`Socket error on ${socket.id} (${userRoom}): ${error.message}`);
        });

        socket.on("disconnect", (reason) => {
            logger.info(`Socket disconnected: ${socket.id} (${userRoom}), reason: ${reason}`);
        });
    });

    ioInstance = io;
    return io;
}

export function getSocketServer(): TypedSocketServer | null {
    return ioInstance;
}

export function disconnectUserSockets(userId: string): void {
    if (!ioInstance) {
        return;
    }
    ioInstance.in(getUserRoom(userId)).disconnectSockets(true);
}

export function emitToUser<E extends keyof ServerToClientEvents>(
    userId: string,
    event: E,
    ...args: Parameters<ServerToClientEvents[E]>
): void {
    if (!ioInstance) {
        return;
    }
    ioInstance.to(getUserRoom(userId)).emit(event, ...args);
}
