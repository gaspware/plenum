import { emit } from "./events";
import type { RunContext } from "./agent";

/** Says in the chat that the run is paused. Undefined when nobody is there to read it. */
export const waitNotice = ({ db, conversationId, unattended }: RunContext) =>
  unattended ? undefined : () => emit(db, conversationId, {
    type: "notice",
    text: "Paused: the model runs on your PC. Open Plenum there with the model server running, or press Stop.",
  });
