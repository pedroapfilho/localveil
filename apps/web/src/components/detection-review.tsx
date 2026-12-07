import { pluralOf, useTranslations } from "@repo/i18n";
import type { Detection } from "@repo/redact";
import type { PiiLabel } from "@repo/redact-core";
import { APPLY_SCORE } from "@repo/redact-core";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { ScrollArea } from "@repo/ui/components/scroll-area";
import { useMemo } from "react";

type DetectionReviewProps = {
  covered: ReadonlyArray<string>;
  detections: Array<Detection>;
  onApply: (covered: ReadonlyArray<string>) => void;
  onCoveredChange: (covered: ReadonlyArray<string>) => void;
};

type Group = { detections: Array<Detection>; label: PiiLabel };

type DetectionToggleProps = {
  checked: boolean;
  detail: string;
  detection: Detection;
  onToggle: (id: string) => void;
};

const DetectionToggle = ({ checked, detail, detection, onToggle }: DetectionToggleProps) => {
  const { t } = useTranslations();

  return (
    <label
      aria-label={t("review.toggle", { preview: detection.preview })}
      className="hover:bg-muted/60 active:bg-muted/60 flex min-h-6 cursor-pointer items-start gap-2 rounded-sm px-1 py-1 text-sm"
    >
      <Checkbox
        checked={checked}
        onCheckedChange={() => {
          onToggle(detection.id);
        }}
      />
      <span className="min-w-0 font-mono text-xs wrap-anywhere">{detection.preview}</span>
      <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">{detail}</span>
    </label>
  );
};

const percentOf = (detection: Detection) => `${(detection.score * 100).toFixed(0)}%`;

type Row = { group: Group; kind: "header" } | { detection: Detection; kind: "row" };

const groupByLabel = (detections: Array<Detection>): Array<Group> => {
  const groups = new Map<PiiLabel, Array<Detection>>();

  for (const detection of detections) {
    const existing = groups.get(detection.label);

    if (existing === undefined) {
      groups.set(detection.label, [detection]);
    } else {
      existing.push(detection);
    }
  }

  return [...groups.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([label, found]) => ({
      detections: found.toSorted((left, right) => left.score - right.score),
      label,
    }));
};

const DetectionReview = ({
  covered,
  detections,
  onApply,
  onCoveredChange,
}: DetectionReviewProps) => {
  const { locale, t } = useTranslations();

  const certain = useMemo(
    () => detections.filter((entry) => entry.score >= APPLY_SCORE),
    [detections],
  );

  const maybe = useMemo(
    () => detections.filter((entry) => entry.score < APPLY_SCORE),
    [detections],
  );

  const groups = useMemo(() => groupByLabel(certain), [certain]);
  const painting = useMemo(() => new Set(covered), [covered]);

  const applyCovered = () => {
    onApply(covered);
  };

  if (certain.length === 0 && maybe.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">{t("review.nothing")}</p>
        <Button className="self-start" onClick={applyCovered} size="sm">
          {t("review.apply")}
        </Button>
      </div>
    );
  }

  const toggle = (id: string) => {
    onCoveredChange(painting.has(id) ? covered.filter((other) => other !== id) : [...covered, id]);
  };

  const dismissGroup = (group: Group) => {
    const ids = new Set(group.detections.map((detection) => detection.id));

    onCoveredChange(covered.filter((id) => !ids.has(id)));
  };

  const rows: Array<Row> = [];

  for (const group of groups) {
    rows.push({ group, kind: "header" });

    for (const detection of group.detections) {
      rows.push({ detection, kind: "row" });
    }
  }

  const renderRow = (row: Row) => {
    if (row.kind === "header") {
      return (
        <div
          className="bg-background/95 flex flex-wrap items-center justify-between gap-x-2 py-1"
          key={`header-${row.group.label}`}
        >
          <span className="text-xs font-medium">{t(`label.${row.group.label}`)}</span>
          <Button
            aria-label={t("review.dismissGroup", { label: t(`label.${row.group.label}`) })}
            onClick={() => {
              dismissGroup(row.group);
            }}
            size="sm"
            variant="ghost"
          >
            {t("review.dismissAll")}
          </Button>
        </div>
      );
    }

    const { detection } = row;

    const page =
      detection.page === undefined ? "" : `${t("review.page", { number: detection.page + 1 })} · `;

    return (
      <DetectionToggle
        checked={painting.has(detection.id)}
        detail={`${page}${percentOf(detection)}`}
        detection={detection}
        key={detection.id}
        onToggle={toggle}
      />
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {certain.length === 0 ? null : (
        <>
          <p className="text-muted-foreground text-sm">
            {t(`review.heading.${pluralOf(locale, certain.length)}`, { count: certain.length })}
          </p>

          <ScrollArea className="flex max-h-80 flex-col">
            <div className="*:detection-row flex flex-col">{rows.map(renderRow)}</div>
          </ScrollArea>
        </>
      )}

      {maybe.length === 0 ? null : (
        <details className="border-foreground/10 rounded-md border p-2">
          <summary className="cursor-pointer text-xs font-medium">
            {t("review.suggestions", { count: maybe.length })}
          </summary>

          <p className="text-muted-foreground pt-1 pb-2 text-xs">{t("review.suggestionsHint")}</p>

          <ScrollArea className="flex max-h-80 flex-col">
            <div className="*:detection-row flex flex-col">
              {maybe.map((detection) => (
                <DetectionToggle
                  checked={painting.has(detection.id)}
                  detail={`${t(`label.${detection.label}`)} · ${percentOf(detection)}`}
                  detection={detection}
                  key={detection.id}
                  onToggle={toggle}
                />
              ))}
            </div>
          </ScrollArea>
        </details>
      )}

      <p aria-live="polite" className="text-muted-foreground text-xs tabular-nums">
        {t(`review.kept.${pluralOf(locale, painting.size)}`, {
          count: painting.size,
          total: detections.length,
        })}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button onClick={applyCovered} size="sm">
          {t("review.apply")}
        </Button>
        <Button
          onClick={() => {
            onApply([...new Set([...covered, ...certain.map((detection) => detection.id)])]);
          }}
          size="sm"
          variant="outline"
        >
          {t("review.keepAll")}
        </Button>
      </div>
    </div>
  );
};

export { DetectionReview };
