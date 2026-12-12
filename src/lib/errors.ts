import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { reportError } from "./logger";
import { t } from "@/i18n";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly publicMessage: string;

  constructor(statusCode: number, code: string, publicMessage: string) {
    super(publicMessage);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.publicMessage = publicMessage;
  }
}

export function handleApiError(error: unknown, route: string): NextResponse {
  if (error instanceof AppError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.publicMessage } },
      { status: error.statusCode }
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Please check the highlighted fields and try again.",
          fields: error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      },
      { status: 400 }
    );
  }

  reportError(error, { route });
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: t("common.unexpectedError"),
      },
    },
    { status: 500 }
  );
}
