// The one clue the game has until it can play boards.

import { type Clue, clueId } from "../boards/schema";

export const TEST_CLUE_ID = clueId(0, 0, 0);

export const TEST_CLUE: Clue = {
  value: 200,
  clue: "These striped insects turn nectar into honey.",
  response: "What are bees?",
};
