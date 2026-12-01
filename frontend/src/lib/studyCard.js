const idPattern = /^p-[a-z0-9]{8,40}$/;
export const conditions = ["desktop", "touchpad", "keyboard", "pointer", "touch", "autofill", "other"];

export function parseStudyCard(text) {
  const card = JSON.parse(text);
  if (card.format !== "browser-study-task-card-v1" || !idPattern.test(card.typist) ||
      !Array.isArray(card.tasks) || card.tasks.length < 1 || card.tasks.length > 100 ||
      !card.tasks.every((task) => task && idPattern.test(task.account) && conditions.includes(task.condition) &&
        ["enrollment", "probe"].includes(task.phase) &&
        (task.phase !== "enrollment" || task.account === card.typist) &&
        (task.assignment_id === undefined || /^[0-9a-f]{24}$/.test(task.assignment_id)) &&
        Number.isInteger(task.visit) && task.visit >= 1 && task.visit <= 10 &&
        Number.isInteger(task.attempts) && task.attempts >= 1 && task.attempts <= 12)) {
    throw new Error("Use a valid study task card from your coordinator.");
  }
  const assignments = card.tasks.map((task) => task.assignment_id).filter(Boolean);
  if (new Set(assignments).size !== assignments.length) throw new Error("This task card repeats an assignment.");
  return card;
}

export function prepareStudyRecording(recording, condition, assigned = false) {
  const output = { ...recording };
  if (condition === "pointer") output.keyboard = [];
  if (condition === "keyboard") output.pointer = [];
  const pairs = output.keyboard.slice(0, 96).length;
  const moves = output.pointer.slice(0, 257).filter((point, index, points) =>
    index > 0 && (point.x !== points[index - 1].x || point.y !== points[index - 1].y)).length;
  const deliberate = condition === "autofill" || condition === "touch";
  const keyboard = pairs >= 8;
  const pointer = moves >= 12;
  const requiresBoth = assigned && (condition === "desktop" || condition === "touchpad");
  const usable = requiresBoth ? keyboard && pointer : keyboard || pointer;
  return { recording: output, pairs, moves, keyboardQualified: keyboard, pointerQualified: pointer,
    keep: usable || deliberate };
}
