import { useState } from "react";

import { useModelLibrary } from "../model-library";
import { useJobStore } from "../store";

import type { FixtureName } from "./fixtures";
import { FIXTURES, isFixtureName } from "./fixtures";

const SEGMENTS: Array<[FixtureName, string]> = [
  ["demo", "Demo data"],
  ["worst", "Worst case"],
  ["empty", "Empty"],
  ["one", "One"],
  ["huge", "1,000 rows"],
];

const seed = (name: FixtureName) => {
  const { entries, jobs, modelLoading } = FIXTURES[name];

  useJobStore.setState({ jobs, modelLoading });
  useModelLibrary.setState({ entries });
};

const fromUrl = () => {
  const name = new URLSearchParams(globalThis.location.search).get("data");

  return isFixtureName(name) ? name : undefined;
};

const initial = fromUrl();

if (initial !== undefined) {
  seed(initial);
}

const DataToggle = () => {
  const [active, setActive] = useState(initial);

  const pick = (name: FixtureName) => {
    const url = new URL(globalThis.location.href);

    url.searchParams.set("data", name);
    globalThis.history.replaceState(null, "", url);
    seed(name);
    setActive(name);
  };

  return (
    <div className="bg-muted fixed bottom-3 left-1/2 z-50 flex -translate-x-1/2 gap-0.5 rounded-lg p-0.5 font-sans text-xs shadow-md">
      {SEGMENTS.map(([name, label]) => (
        <button
          aria-pressed={active === name}
          className="aria-pressed:bg-background rounded-md px-2 py-1 whitespace-nowrap aria-pressed:shadow-xs"
          key={name}
          onClick={() => {
            pick(name);
          }}
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
};

export { DataToggle };
