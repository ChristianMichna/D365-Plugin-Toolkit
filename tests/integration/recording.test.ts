import { expect, test } from "vitest";
import { readRecording, variablesAfter, variablesAt, type RawRecording } from "../../src/core/recording";

/** What helper/Helper/EventLog.cs leaves of a long loop: its start, what happened in the gap, and its end. */
const LONG: RawRecording = {
    durationMs: 900,
    outputs: [],
    target: [],
    error: null,
    methods: [{ name: "Loop.Run", file: "Loop.cs" }],
    events: [
        ["e", 1, 0],
        ["l", 1, 10, 1],
        ["v", 1, "sum", "int", "0"],
        ["l", 1, 11, 2],
        ["skip", 5000],
        ["c", 1, "RetrieveMultiple", "account", "", "", null, 400, 5],
        ["t", 1, "half way"],
        ["c", 1, "RetrieveMultiple", "account", "", "", null, 500, 5],
        ["v", 1, "sum", "int", "4600"],
        ["l", 1, 11, 800],
        ["v", 1, "sum", "int", "4700"],
        ["l", 1, 12, 801],
        ["c", 1, "Create", "task", "", "", null, 802, 5],
    ],
};

test("names no line for what happened in the part that is left out", () => {
    const { calls, traces, steps, skipped } = readRecording(LONG);
    expect(skipped).toBe(5000);
    expect(calls.map(({ step }) => step)).toEqual([null, null, 3]);
    expect(steps[3]?.line).toBe(12);
    // Its place in time is known all the same.
    expect(traces).toEqual([{ step: null, ms: 400, text: "half way" }]);
});

test("does not say that a line has set what was set in the part that is left out", () => {
    const recording = readRecording(LONG);
    expect(variablesAt(recording, 2)).toEqual([{ name: "sum", type: "int", text: "4600", isNew: false }]);
    expect(variablesAt(recording, 3)).toEqual([{ name: "sum", type: "int", text: "4700", isNew: true }]);
    expect(variablesAfter(recording, 1)).toEqual([{ name: "sum", type: "int", text: "0", isNew: false }]);
    expect(variablesAfter(recording, 2)).toEqual([{ name: "sum", type: "int", text: "4700", isNew: true }]);
});

test("shows no old values where they were not read any more", () => {
    const recording = readRecording({ ...LONG, events: [...LONG.events.slice(0, 4), ["novalues"], ["l", 1, 12, 20_000]] });
    expect(variablesAt(recording, 1)).toHaveLength(1);
    expect(variablesAt(recording, 2)).toEqual([]);
    expect(variablesAfter(recording, 2)).toEqual([]);
});

test("names an error of Dataverse the way the code does", () => {
    const type = "System.ServiceModel.FaultException`1[[Microsoft.Xrm.Sdk.OrganizationServiceFault, Microsoft.Xrm.Sdk, Version=9.0.0.0, Culture=neutral]]";
    const message = "'Account' entity doesn't contain attribute with Name = 'industrycod'";
    const { crash } = readRecording({ ...LONG, events: [...LONG.events, ["x", 1, type, message]], error: { type, message, at: LONG.events.length } });
    expect(crash?.origin).toEqual({ step: 3, type: "System.ServiceModel.FaultException<Microsoft.Xrm.Sdk.OrganizationServiceFault>", message });
});
