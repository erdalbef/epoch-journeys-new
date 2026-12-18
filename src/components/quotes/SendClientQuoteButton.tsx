"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

type Mode = "client" | "agent";

type Props = {
  quoteId: string;
  mode?: Mode;
  disabled?: boolean;
};

type SendResponse = {
  ok?: boolean;
  error?: string;
  message?: string;
};

export default function SendClientQuoteButton({
  quoteId,
  mode = "client",
  disabled = false,
}: Props) {
  const [loading, setLoading] = useState(false);
  const sending = useRef(false);
  const router = useRouter();

  async function handleSend() {
    if (sending.current || disabled) return;
    sending.current = true;

    try {
      setLoading(true);

      const endpoint =
        mode === "client"
          ? `/api/quotes/${quoteId}/send-client-pdf`
          : `/api/quotes/${quoteId}/send-agent-client-pdf`;

      const res = await fetch(endpoint, {
        method: "POST",
      });

      const contentType = res.headers.get("content-type") ?? "";
      let data: SendResponse = {};

      if (contentType.includes("application/json")) {
        data = (await res.json()) as SendResponse;
      } else {
        const text = await res.text();
        throw new Error(
          text || `Server returned non-JSON response (${res.status}).`
        );
      }

      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to send email.");
      }

      toast.success(
        data.message ||
          (mode === "client"
            ? "Partner PDF email sent successfully."
            : "Agent PDF email sent successfully.")
      );
      router.refresh();
    } catch (error) {
      console.error("Failed to send quote email:", error);

      toast.error(
        error instanceof Error ? error.message : "Failed to send email."
      );
    } finally {
      sending.current = false;
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleSend}
      disabled={loading || disabled}
      className={actionButtonClass("attention")}
      title={
        disabled
          ? "Generate the PDF first and complete required fields."
          : undefined
      }
    >
      {loading
        ? "Sending..."
        : mode === "client"
        ? "Send Partner PDF"
        : "Send Agent PDF"}
    </button>
  );
}