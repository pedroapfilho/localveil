import type { MessageKey } from "@repo/i18n";
import { pluralOf, useTranslations } from "@repo/i18n";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from "@repo/ui/components/attachment";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import { FractionProgress } from "@repo/ui/compositions/fraction-progress";
import { cn } from "@repo/ui/lib/utils";
import {
  ChevronDownIcon,
  FileTextIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { m } from "motion/react";
import { useState } from "react";

import { APPEAR, LEAVE, staggered } from "../motion";
import type { Job, JobPhase } from "../store";
import { isInFlight, isWorking, progressOf, stageOf } from "../store";

import { DetectionReview } from "./detection-review";
import { GlossaryText } from "./glossary-text";

const PHASES = {
  analysing: { attachment: "processing", label: "status.running", tone: "text-foreground" },
  applying: { attachment: "processing", label: "status.running", tone: "text-foreground" },
  done: { attachment: "done", label: "status.done", tone: "text-success" },
  error: { attachment: "error", label: "status.error", tone: "text-destructive" },
  queued: { attachment: "idle", label: "status.queued", tone: "text-muted-foreground" },
  reviewing: { attachment: "done", label: "status.reviewing", tone: "text-foreground" },
} as const satisfies Record<JobPhase, { attachment: string; label: MessageKey; tone: string }>;

const JobStatusSummary = ({ job, modelLoading }: { job: Job; modelLoading: boolean }) => {
  const { locale, t } = useTranslations();
  const { label, tone } = PHASES[job.phase];

  const describeResult = () => {
    if (job.phase !== "done") {
      return undefined;
    }

    return job.result.redactionCount === 0
      ? t("files.noRedactions")
      : t(`files.redactions.${pluralOf(locale, job.result.redactionCount)}`, {
          count: job.result.redactionCount,
        });
  };

  const stage = stageOf(job, modelLoading);
  const detail = stage === undefined ? describeResult() : t(stage);

  return (
    <>
      <AttachmentDescription title={detail === undefined ? t(label) : `${t(label)} · ${detail}`}>
        <span className={cn("flex items-center gap-1.5", tone)}>
          {isWorking(job) ? (
            <LoaderCircleIcon aria-hidden className="size-3 shrink-0 motion-safe:animate-spin" />
          ) : (
            <span aria-hidden className="flex size-3 shrink-0 items-center justify-center">
              <span className="size-1.5 rounded-full bg-current" />
            </span>
          )}

          <span className={detail === undefined ? "truncate" : "shrink-0"}>{t(label)}</span>

          {detail === undefined ? null : (
            <>
              <span aria-hidden>·</span>

              <span className="text-muted-foreground truncate">{detail}</span>
            </>
          )}
        </span>
      </AttachmentDescription>

      {isInFlight(job) ? (
        <FractionProgress className="mt-1.5" label={job.path} value={progressOf(job)} />
      ) : (
        <div aria-hidden className="mt-1.5 h-1" />
      )}
    </>
  );
};

type JobRowProps = {
  index: number;
  job: Job;
  modelLoading: boolean;
  onApply: (id: string, covered: ReadonlyArray<string>) => void;
  onCoveredChange: (id: string, covered: ReadonlyArray<string>) => void;
  onRemove: (ids: ReadonlyArray<string>) => void;
  onSelect: (id: string, selected: boolean) => void;
  selected: boolean;
};

const JobRow = ({
  index,
  job,
  modelLoading,
  onApply,
  onCoveredChange,
  onRemove,
  onSelect,
  selected,
}: JobRowProps) => {
  const { t } = useTranslations();
  const { id, path: name } = job;
  const folder = name.slice(0, name.lastIndexOf("/") + 1);

  const warnings = job.phase === "done" ? job.result.warnings : [];
  const failure = job.phase === "error";
  const reviewing = job.phase === "reviewing";

  const hasDetails = failure || reviewing || warnings.length > 0;

  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  const open = chosen ?? (failure || reviewing);

  const handleRemove = () => {
    onRemove([id]);
  };

  const handleSelect = () => {
    onSelect(id, !selected);
  };

  return (
    <m.li
      animate={{ opacity: 1, transform: "translateY(0px)", transition: staggered(index) }}
      exit={{ opacity: 0, transform: "translateY(-4px)", transition: LEAVE }}
      initial={{ opacity: 0, transform: "translateY(-6px)" }}
      layout="position"
      transition={APPEAR}
    >
      <Collapsible onOpenChange={setChosen} open={open}>
        <Attachment
          className="w-full"
          orientation="horizontal"
          state={PHASES[job.phase].attachment}
        >
          <div className="w-full">
            <div className="flex w-full gap-3">
              <span className="flex h-lh items-center text-base sm:text-sm">
                <Checkbox
                  aria-label={t("files.select", { name })}
                  checked={selected}
                  onCheckedChange={handleSelect}
                />
              </span>

              <AttachmentMedia>
                <FileTextIcon aria-hidden className="size-4 shrink-0" />
              </AttachmentMedia>

              <AttachmentContent>
                <AttachmentTitle className="flex" title={name}>
                  <span className="text-muted-foreground min-w-0 truncate">{folder}</span>

                  <span className="max-w-full shrink-0 truncate">{name.slice(folder.length)}</span>
                </AttachmentTitle>

                <JobStatusSummary job={job} modelLoading={modelLoading} />
              </AttachmentContent>

              <AttachmentActions>
                {hasDetails ? (
                  <CollapsibleTrigger
                    aria-label={t("files.details", { name })}
                    className="relative flex size-7 items-center justify-center"
                    render={<Button size="icon-sm" variant="ghost" />}
                  >
                    <ChevronDownIcon
                      aria-hidden
                      className="ease-out-expo size-4 shrink-0 transition-transform duration-200 in-data-panel-open:rotate-180 motion-reduce:transition-none"
                    />

                    <span
                      aria-hidden
                      className="absolute -inset-x-1 -inset-y-3 pointer-fine:hidden"
                    />
                  </CollapsibleTrigger>
                ) : null}

                <AttachmentAction
                  aria-label={t("files.remove", { name })}
                  className="relative"
                  onClick={handleRemove}
                >
                  <XIcon aria-hidden />

                  <span
                    aria-hidden
                    className="absolute -inset-x-1 -inset-y-3 pointer-fine:hidden"
                  />
                </AttachmentAction>
              </AttachmentActions>
            </div>

            <CollapsibleContent className="w-full">
              <div className="pt-3">
                <div className="border-foreground/10 flex flex-col gap-3 border-t pt-3 pl-8">
                  {job.phase === "reviewing" ? (
                    <DetectionReview
                      covered={job.covered}
                      detections={job.analysis.detections}
                      onApply={(covered) => {
                        onApply(id, covered);
                      }}
                      onCoveredChange={(next) => {
                        onCoveredChange(id, next);
                      }}
                    />
                  ) : null}

                  {job.phase === "error" ? (
                    <p className="text-destructive text-sm wrap-anywhere">
                      {job.failure === undefined ? job.error : t(job.failure)}
                    </p>
                  ) : null}

                  {warnings.map((warning) => (
                    <p
                      className="text-warning flex items-start gap-1.5 text-base text-pretty sm:text-sm"
                      key={warning}
                    >
                      <TriangleAlertIcon aria-hidden className="size-4 h-lh shrink-0" />

                      <GlossaryText>{t(warning)}</GlossaryText>
                    </p>
                  ))}
                </div>
              </div>
            </CollapsibleContent>
          </div>
        </Attachment>
      </Collapsible>
    </m.li>
  );
};

export { JobRow };
