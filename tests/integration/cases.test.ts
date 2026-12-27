/** The test cases of the user, run by an AI. The window saves them (tests/ui/cases.test.tsx). */
import { afterEach, expect, test } from "vitest";
import { correct } from "../../src/adapters/fake/demoWorld";
import { changeCases, type TestCase } from "../../src/core/cases";
import type { LocalStore } from "../../src/core/ports";
import { connect, disconnect, errorOf, resultOf, toDisk } from "../support/agent";

const FRAMEWORK = "6f1c2a40-0000-4000-8000-000000009be2";
const SERVICE = "6f1c2a40-0000-4000-8000-000000009be3";
const CONTOSO = { id: "contoso", address: "https://contoso.example", name: "Contoso", stage: "Dev" };

const approve = (name: string, value: string, expected: TestCase["expected"] = null): TestCase => ({
    id: name,
    name,
    target: "con_ApproveOpportunity",
    className: "Contoso.Sales.ApproveOpportunity",
    inputs: [{ name: "Target", type: "EntityReference", table: "opportunity", value }],
    record: null,
    expected,
});
const twoSteps = { error: null, values: [{ name: "ApprovalCount", text: "2" }], calls: ["Create task", "Create task"] };

const save = (store: LocalStore, cases: TestCase[]) => changeCases(store, CONTOSO, "Contoso.Sales", () => cases);

afterEach(disconnect);

test("tells which cases come out as expected, before and after a correction", async () => {
    const { world, localStore } = connect();
    await save(localStore, [
        approve("over the limit", SERVICE, twoSteps),
        approve("no revenue", FRAMEWORK),
        { ...approve("gone", SERVICE), target: "con_Old" },
    ]);
    expect(await resultOf({ action: "test" })).toMatchObject({
        project: "Contoso.Sales",
        asExpected: 1,
        otherResult: 1,
        notRun: 1,
        cases: [
            { case: "over the limit", target: "con_ApproveOpportunity", run: 1, result: "asExpected" },
            {
                case: "no revenue",
                run: 2,
                result: "otherResult",
                expected: "no error",
                got: { error: expect.any(String) as string },
                errorAt: { line: 16 },
            },
            { case: "gone", result: "notRun", why: expect.stringContaining("not there any more") as string },
        ],
    });
    expect(world.asked).toEqual(world.asked.map(() => expect.objectContaining({ keep: false }) as unknown));

    correct(world);
    toDisk(world);
    expect(await resultOf({ action: "test" })).toMatchObject({ asExpected: 2, otherResult: 0 });
    // The runs of the cases can be read and compared like all others.
    expect(await resultOf({ action: "compare" })).toMatchObject({ before: { run: 2, outcome: "failed" }, after: { run: 4, outcome: "completed" } });
});

test("shows what is different from the expected result", async () => {
    const { localStore } = connect();
    const expected = { ...twoSteps, values: [{ name: "ApprovalCount", text: "1" }], calls: ["Create task"] };
    await save(localStore, [approve("over the limit", SERVICE, expected)]);
    expect(await resultOf({ action: "test" })).toMatchObject({
        cases: [
            {
                result: "otherResult",
                expected: { values: { ApprovalCount: "1" }, calls: ["Create task"] },
                got: { values: { ApprovalCount: "2" }, calls: ["Create task", "Create task"] },
            },
        ],
    });
});

test("says that only the user can save cases", async () => {
    connect();
    expect(await errorOf({ action: "test" })).toMatch(/Only the user can save some/);
});
