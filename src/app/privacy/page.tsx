import Link from "next/link";
import { getAppConfig } from "@/config/app";

export const dynamic = "force-dynamic";

export default function PrivacyPage() {
  const config = getAppConfig();

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <Link href="/" className="text-xs text-mute underline hover:text-ink">
        ← {config.appName}
      </Link>
      <h1 className="mt-3 text-3xl">Privacy &amp; Face Data Policy</h1>
      <p className="mt-1 text-xs text-mute">
        Policy version {config.privacyPolicyVersion} · Plain-language summary
      </p>

      <div className="surface-card mt-6 space-y-5 p-6 text-sm leading-relaxed text-ink">
        <section>
          <h2 className="text-lg">1. What your selfie is used for</h2>
          <p className="mt-1.5 text-mute">
            Your selfie is used strictly to find photos you appear in inside the single
            event gallery you opened. We never search across different events, never train
            AI models on your face, and never sell biometric data.
          </p>
        </section>

        <section>
          <h2 className="text-lg">2. How long data is kept</h2>
          <p className="mt-1.5 text-mute">
            Your selfie image is processed in memory and discarded immediately after
            matching. Your guest session and match results expire automatically after{" "}
            <strong>{config.retention.selfieHours} hours</strong>, and event face indexes
            are deleted automatically within{" "}
            <strong>{config.retention.eventFaceDays} days</strong> after the event (or
            sooner if the photographer ends the event).
          </p>
        </section>

        <section>
          <h2 className="text-lg">3. Your rights &amp; controls</h2>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-mute">
            <li>
              <strong>Delete my selfie &amp; data now:</strong> available on every event
              page and removes your match results and session immediately.
            </li>
            <li>
              <strong>Not me / Report a privacy concern:</strong> available on every photo
              to remove wrong matches or ask the photographer to hide a photo.
            </li>
            <li>
              <strong>Opt out of search:</strong> you can ask to be excluded from face
              searches at an event.
            </li>
            <li>
              <strong>Children&apos;s privacy:</strong> searching for children&apos;s faces
              is turned off by default per event, and requires explicit parent/guardian
              consent when enabled. Automated age estimation is approximate and not
              infallible.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg">4. Data controller &amp; requests</h2>
          <p className="mt-1.5 text-mute">
            The event photographer is the data controller for event photographs. For data
            protection requests or complaints, contact{" "}
            <a
              href={`mailto:${config.dataRequestEmail}`}
              className="font-medium text-accent underline"
            >
              {config.dataRequestEmail}
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
