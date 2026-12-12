import { generateSecureToken } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import type { MessageProvider, SendMessageInput, SendMessageResult } from "./types";

export interface CapturedMockMessage {
  messageId: string;
  channel: SendMessageInput["channel"];
  purpose: SendMessageInput["purpose"];
  recipient: string;
  subject?: string;
  body: string;
  sentAt: Date;
}

/**
 * Console/in-memory mock MessageProvider for local dev and automated tests.
 * Never logs raw recipient addresses/phones or tokens to stdout.
 */
export class ConsoleMockMessageProvider implements MessageProvider {
  readonly name = "mock";
  private readonly outbox: CapturedMockMessage[] = [];

  async send(input: SendMessageInput): Promise<SendMessageResult> {
    const messageId = `mock_msg_${generateSecureToken(8)}`;
    this.outbox.push({
      messageId,
      channel: input.channel,
      purpose: input.purpose,
      recipient: input.recipient,
      subject: input.subject,
      body: input.body,
      sentAt: new Date(),
    });

    logger.info("mock_message_dispatched", {
      messageId,
      channel: input.channel,
      purpose: input.purpose,
      bodyLength: input.body.length,
    });

    return {
      messageId,
      channel: input.channel,
      delivered: true,
    };
  }

  buildWhatsAppShareUrl(message: string, phoneE164?: string): string {
    const encoded = encodeURIComponent(message);
    if (phoneE164) {
      const digits = phoneE164.replace(/[^\d]/g, "");
      return `https://wa.me/${digits}?text=${encoded}`;
    }
    return `https://wa.me/?text=${encoded}`;
  }

  getOutbox(): ReadonlyArray<CapturedMockMessage> {
    return this.outbox;
  }

  clearOutbox(): void {
    this.outbox.length = 0;
  }
}
