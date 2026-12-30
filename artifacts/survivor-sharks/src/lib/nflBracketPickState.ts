export function getNflBracketPickVisualState(input: {
  winnerCorrect: boolean | null;
  gameCompleted: boolean;
  predictedTeamEliminated: boolean;
}): "alive" | "eliminated" | "correct" | "incorrect" | "processing" | null {
  if (input.winnerCorrect === true) return "correct";
  if (input.winnerCorrect === false) return "incorrect";
  if (input.gameCompleted) return "processing";
  if (input.predictedTeamEliminated) return "eliminated";
  return "alive";
}