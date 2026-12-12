import { getEnv } from "@/config/env";
import { AwsRekognitionProvider } from "./face/aws-rekognition";
import { MockFaceProvider } from "./face/mock";
import type { FaceProvider } from "./face/types";
import { ConsoleMockMessageProvider } from "./message/mock";
import type { MessageProvider } from "./message/types";
import { MockPaymentProvider } from "./payment/mock";
import { PaystackProvider } from "./payment/paystack";
import type { PaymentProvider } from "./payment/types";
import { BullMqJobQueue } from "./queue/bullmq";
import { InMemoryJobQueue } from "./queue/memory";
import type { JobQueue } from "./queue/types";
import { LocalStorageProvider } from "./storage/local";
import { S3StorageProvider } from "./storage/s3";
import type { StorageProvider } from "./storage/types";

let faceProvider: FaceProvider | null = null;
let paymentProvider: PaymentProvider | null = null;
let messageProvider: MessageProvider | null = null;
let storageProvider: StorageProvider | null = null;
let jobQueue: JobQueue | null = null;

export function getFaceProvider(): FaceProvider {
  if (!faceProvider) {
    const env = getEnv();
    faceProvider =
      env.FACE_PROVIDER === "aws_rekognition"
        ? new AwsRekognitionProvider()
        : new MockFaceProvider();
  }
  return faceProvider;
}

export function getPaymentProvider(): PaymentProvider {
  if (!paymentProvider) {
    const env = getEnv();
    paymentProvider =
      env.PAYMENT_PROVIDER === "paystack"
        ? new PaystackProvider()
        : new MockPaymentProvider();
  }
  return paymentProvider;
}

export function getMessageProvider(): MessageProvider {
  if (!messageProvider) {
    // Additional SMS/WhatsApp providers plug in here once Open Decision #4 is confirmed.
    messageProvider = new ConsoleMockMessageProvider();
  }
  return messageProvider;
}

export function getStorageProvider(): StorageProvider {
  if (!storageProvider) {
    const env = getEnv();
    storageProvider =
      env.STORAGE_PROVIDER === "s3"
        ? new S3StorageProvider()
        : new LocalStorageProvider();
  }
  return storageProvider;
}

export function getJobQueue(): JobQueue {
  if (!jobQueue) {
    const env = getEnv();
    jobQueue =
      env.QUEUE_PROVIDER === "bullmq"
        ? new BullMqJobQueue()
        : new InMemoryJobQueue();
  }
  return jobQueue;
}

export function getProviderSummary() {
  return {
    face: getFaceProvider().name,
    payment: getPaymentProvider().name,
    message: getMessageProvider().name,
    storage: getStorageProvider().name,
    queue: getJobQueue().name,
  };
}

export function resetProvidersForTesting(): void {
  faceProvider = null;
  paymentProvider = null;
  messageProvider = null;
  storageProvider = null;
  jobQueue = null;
}
