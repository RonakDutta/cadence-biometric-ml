import test from "node:test";
import assert from "node:assert/strict";
import { capturePointer, createTimingCapture } from "../frontend/src/lib/browserTiming.js";

test("overlapping keys use distinct dwell times and export timing only", () => {
  const c = createTimingCapture(100);
  c.keyDown("KeyA", 110);
  c.keyDown("KeyB", 115);
  c.keyUp("KeyA", 140);
  c.keyUp("KeyB", 155);
  c.keyDown("KeyC", 160);
  c.clearHeld();
  c.keyUp("KeyC", 180);
  c.pointer("move", 0.2, 0.3, 200);
  c.pointer("move", 0.3, 0.3, 202);
  c.pointer("press", 1.2, 0.3, 205);
  c.pointer("press", 0.4, 0.5, 205);
  c.pointer("press", 0.4, 0.5, 204);
  assert.deepEqual(c.finish(), {
    schema_version: "browser-timing-v1",
    keyboard: [{ start_ms: 10, end_ms: 40 }, { start_ms: 15, end_ms: 55 }],
    pointer: [
      { at_ms: 100, x: .2, y: .3, kind: "move" },
      { at_ms: 105, x: 1, y: .3, kind: "press" },
    ],
  });
});

test("pointer capture preserves angles in a rectangular capture region", () => {
  let coordinates;
  const area = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 800, height: 200 }) };
  const event = { isTrusted: true, pointerType: "mouse", currentTarget: area, clientX: 110, clientY: 120 };
  capturePointer({ pointer: (_, x, y) => { coordinates = [x, y]; } }, event, "move");
  assert.deepEqual(coordinates, [.125, .125]);
});

test("practice progress counts each accepted move once across repeated reads", () => {
  const capture = createTimingCapture(0);
  for (let i = 0; i < 8; i += 1) {
    capture.keyDown("KeyA", i * 60);
    capture.keyUp("KeyA", i * 60 + 32);
  }
  capture.pointer("move", .1, .2, 500);
  capture.pointer("move", .2, .2, 530);
  assert.deepEqual(capture.practiceProgress(), { typing: 100, movement: 8 });
  assert.equal(capture.pointer("move", .3, .2, 535), undefined);
  assert.deepEqual(capture.practiceProgress(), { typing: 100, movement: 8 });

  capture.pointer("move", .3, .2, 840);
  capture.pointer("move", .4, .2, 870);
  assert.deepEqual(capture.practiceProgress(), { typing: 100, movement: 16 });
  assert.deepEqual(capture.signalProgress(), { typing: 100, movement: 16, keyPairs: 8, pointerMoves: 2 });
  assert.deepEqual(createTimingCapture(0).signalProgress(), { typing: 0, movement: 0, keyPairs: 0, pointerMoves: 0 });
});

test("task cards restrict enrollments to the typist and single-mode exports drop the other stream", async () => {
  const { parseStudyCard, prepareStudyRecording } = await import("../frontend/src/lib/studyCard.js");
  const card = { format: "browser-study-task-card-v1", typist: "p-abcdefgh",
    tasks: [{ visit: 2, account: "p-abcdefgh", phase: "enrollment", condition: "keyboard", attempts: 2 }] };
  assert.equal(parseStudyCard(JSON.stringify(card)).typist, card.typist);
  card.tasks[0].account = "p-ijklmnop";
  assert.throws(() => parseStudyCard(JSON.stringify(card)), /valid study task card/);
  const recording = { schema_version: "browser-timing-v1",
    keyboard: Array.from({ length: 8 }, (_, i) => ({ start_ms: i * 50, end_ms: i * 50 + 25 })),
    pointer: [{ at_ms: 3, x: .2, y: .3, kind: "move" }] };
  assert.equal(prepareStudyRecording(recording, "keyboard").recording.pointer.length, 0);
  assert.equal(prepareStudyRecording(recording, "keyboard").keep, true);
  assert.equal(prepareStudyRecording(recording, "pointer").keep, false);
  assert.equal(prepareStudyRecording(recording, "desktop").keep, true);
  assert.equal(prepareStudyRecording(recording, "desktop", true).keep, false);
  const trace = Array.from({ length: 13 }, (_, i) => ({ at_ms: 3 + i * 25, x: i / 20, y: .3, kind: "move" }));
  assert.equal(prepareStudyRecording({ ...recording, pointer: trace }, "desktop", true).keep, true);
  assert.equal(prepareStudyRecording({ ...recording, keyboard: [] }, "autofill").keep, true);
});
test("insufficient pilot windows cannot display optimistic guidance", async () => {
  const { observations, resultGuidance, pilotErrorMessage } = await import("../frontend/src/lib/pilotPresentation.js");
  assert.equal(observations.insufficient.label, "Insufficient evidence");
  assert.match(resultGuidance({ observation: "insufficient", recommendation: "low_risk" }), /Try another practice window/);
  assert.match(resultGuidance({ observation: "insufficient", recommendation: "step_up_suggested" }), /extra passkey check/);
  assert.match(pilotErrorMessage({ name: "NotAllowedError" }), /prompt ended before verification/);
});
