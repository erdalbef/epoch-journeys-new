"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
type Props = {
  tourId: string;
  tourTitle: string;
};

export default function ArchiveTourButton({ tourId, tourTitle }: Props) {
  return (
    <form
      action={`/api/tours/${tourId}/archive`}
      method="POST"
      onSubmit={(e) => {
        if (!window.confirm(`Archive "${tourTitle}"?`)) {
          e.preventDefault();
        }
      }}
    >
      <button
        type="submit"
        className={actionButtonClass("attention")}
      >
        Archive
      </button>
    </form>
  );
}