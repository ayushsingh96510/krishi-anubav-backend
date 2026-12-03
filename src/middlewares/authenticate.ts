import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { StatusCodes } from "http-status-codes";
import mongoose from "mongoose";
import { ApiError } from "../utils";
import { envConfig, logger } from "../config";
import { USER_STATUS, type TJwtPayloadToken } from "../modules/user/user.types";
import { UserModel } from "../modules/user/user.model";

export interface AuthenticatedUser {
    id: string;
    phone: string;
    role: string;
}

/**
 * Verifies an access JWT and ensures the user exists and is active.
 * Shared across HTTP authentication and Socket.IO handshake auth.
 */
export async function verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    if (!token.trim()) {
        throw new ApiError(StatusCodes.UNAUTHORIZED, "Authorization token is required");
    }

    try {
        const decoded = jwt.verify(token, envConfig.jwtAccessTokenSecret) as TJwtPayloadToken;

        if (!decoded?.phone || !decoded?.role) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "Invalid access token");
        }

        const userId = decoded.id;
        if (!userId) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "User ID is missing in the token");
        }
        if (!mongoose.Types.ObjectId.isValid(userId)) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "Invalid user ID in the token");
        }

        const user = await UserModel.findById(userId, { _id: 1, phone: 1, role: 1, status: 1 }).lean();
        if (!user) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "User or password incorrect.");
        }

        if (user.status !== USER_STATUS.ACTIVE) {
            throw new ApiError(StatusCodes.FORBIDDEN, "User account is not active.");
        }

        return {
            id: user._id.toString(),
            phone: user.phone,
            role: user.role,
        };
    } catch (error: unknown) {
        if (error instanceof jwt.TokenExpiredError) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "Access token has expired");
        }

        if (error instanceof jwt.JsonWebTokenError) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "Invalid access token");
        }

        if (error instanceof ApiError) {
            throw error;
        }

        const message = error instanceof Error ? error.message : "Unauthorized";
        throw new ApiError(StatusCodes.UNAUTHORIZED, message);
    }
}

const authenticate = async (req: Request, res: Response, next: NextFunction) => {
    try {
        logger.info("Authenticating user...");
        const authorizationHeader = req.headers.authorization;

        if (!authorizationHeader) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "Authorization header is required");
        }

        const [scheme, token] = authorizationHeader.split(" ");

        if (scheme !== "Bearer" || !token) {
            throw new ApiError(StatusCodes.UNAUTHORIZED, "Invalid authorization header format");
        }

        req.user = await verifyAccessToken(token);
        logger.info("User authenticated successfully");
        next();
    } catch (error: unknown) {
        if (error instanceof ApiError) {
            return next(error);
        }

        const message = error instanceof Error ? error.message : "Unauthorized";
        logger.error(`Error occurred while authenticating user: ${message}`);
        return next(new ApiError(StatusCodes.UNAUTHORIZED, message));
    }
};

export default authenticate;