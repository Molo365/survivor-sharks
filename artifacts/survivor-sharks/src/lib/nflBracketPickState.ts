export function getNflBracketPickVisualState(input: {
  winnerCorrect: boolean | null;
  gameCompleted: boolean;
  predictedTeamEliminated: boolean;
}): "alive" | "eliminated" | "correct" | "incorrect" | "processing" | null {
  if (input.predictedTeamEliminated && input.winnerCorrect !== true) return "eliminated";
  if (input.winnerCorrect === true) return "correct";
  if (input.winnerCorrect === false) return "incorrect";
  if (input.gameCompleted) return "processing";
  return "alive";
}