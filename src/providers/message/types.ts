export type MessageChannel = "email" | "sms" | "whatsapp";

export interface SendMessageInput {
  channel: MessageChannel;
  recipient: string;
  subject?: string;
  body: string;
  purpose:
    | "EMAIL_VERIFY"
    | "PASSWORD_RESET"
    | "OTP"
    | "PAY_LATER_LINK"
    | "APPROVAL_NOTICE"
    | "REQUEST_UPDATE"
    | "NEW_PHOTOS_ALERT";
}

export interface SendMessageResult {
  messageId: string;
  channel: MessageChannel;
  delivered: boolean;
}

export interface MessageProvider {
  readonly name: string;
  send(input: SendMessageInput): Promise<SendMessageResult>;
  buildWhatsAppShareUrl(message: string, phoneE164?: string): string;
}
