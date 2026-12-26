import { expect, test } from "vitest";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { createRecordStore } from "../../src/app/recordStore";
import type { Input, InputType } from "../../src/core/helper";
import { prepareInputs } from "../../src/core/inputs";

const ID = "6f1c2a40-0000-4000-8000-000000009be2";
const input = (type: InputType, value: string | null, more: Partial<Input> = {}): Input => ({ name: "Value", type, value, ...more });

test.each<[InputType, string, string | null]>([
    ["Decimal", "1,5", "1.5"],
    ["Money", " -20.75 ", "-20.75"],
    ["Integer", "7", "7"],
    ["Guid", `{${ID.toUpperCase()}}`, ID.toUpperCase()],
    ["String", " as it is ", " as it is "],
    ["Boolean", "false", "false"],
])("a %s typed as %s is sent as %s", (type, typed, sent) => {
    expect(prepareInputs([input(type, typed)])).toEqual({ inputs: [input(type, sent)], problems: {} });
});

test("a date is sent as the same moment everywhere", () => {
    const { inputs } = prepareInputs([input("DateTime", "2027-01-08T10:30")]);
    expect(inputs[0]?.value).toBe(new Date(2027, 0, 8, 10, 30).toISOString());
});

test.each<[string, Input, string]>([
    ["thousands", input("Decimal", "1.234,56"), "number"],
    ["more than fits", input("Integer", "99999999999"), "whole"],
    ["a fraction", input("Integer", "1.5"), "whole"],
    ["a word", input("DateTime", "soon"), "date"],
    ["half an id", input("Guid", "6f1c2a40"), "id"],
    ["a record without its table", input("EntityReference", ID), "table"],
    ["what could be a thousand or a fraction", input("Money", "1,234"), "ambiguous"],
    ["a table without its record", input("EntityReference", null, { table: "account" }), "id"],
    ["a value without a name", input("String", "x", { name: " " }), "name"],
])("refuses %s", (_case, wrong, problem) => {
    expect(prepareInputs([wrong])).toEqual({ inputs: [], problems: { 0: problem } });
});

test("leaves out what is empty, unless Dataverse asks for it", () => {
    const inputs = [
        input("String", "", { name: "Comment" }),
        input("StringArray", null, { name: "Tags", items: [] }),
        input("Integer", null, { name: "Count" }),
    ];
    expect(prepareInputs(inputs, { fields: [{ name: "Count", type: "Integer", table: null, isOptional: false }] })).toEqual({
        inputs: [],
        problems: { 2: "required" },
    });
});

test("a line that is only begun is no text of a list", () => {
    const texts = ["a", "", "b", ""].map((value) => input("String", value));
    const { inputs } = prepareInputs([input("StringArray", null, { items: texts })]);
    expect(inputs[0]?.items?.map(({ value }) => value)).toEqual(["a", "", "b"]);
});

test("a table the definition names is not yet a value of the user", () => {
    const record = input("Entity", null, { table: "account", items: [] });
    const field = { name: "Value", type: "Entity" as const, table: "account" };
    expect(prepareInputs([record], { fields: [{ ...field, isOptional: true }] })).toEqual({ inputs: [], problems: {} });
    expect(prepareInputs([record], { fields: [{ ...field, isOptional: false }] })).toEqual({ inputs: [], problems: { 0: "required" } });
    // Where the user has named it, it is a new record.
    expect(prepareInputs([record]).inputs).toHaveLength(1);
});

test("a record goes with its columns, and a wrong one is named by its place", () => {
    const record = input("Entity", null, {
        table: "account",
        items: [input("String", "Contoso", { name: "name" }), input("Money", "1,5", { name: "revenue" })],
    });
    expect(prepareInputs([record]).inputs[0]).toMatchObject({ table: "account", value: null, items: [{ value: "Contoso" }, { value: "1.5" }] });
    record.items![1]!.value = "much";
    expect(prepareInputs([input("String", "x"), record]).problems).toEqual({ "1.1": "number" });
});

test("finds records by a part of the name or by the id", async () => {
    const store = createRecordStore(createFakeHost().client);
    const find = async (table: string, text: string) => {
        await store.getState().find(table, text);
        return store.getState().found;
    };
    expect(await find("opportunity", "frame")).toEqual({ status: "ready", value: [{ id: ID, name: "Framework 2027" }] });
    expect(await find("opportunity", ID)).toMatchObject({ value: [{ name: "Framework 2027" }] });
    expect(await find("account", "")).toMatchObject({ value: [{ name: "Contoso" }, { name: "Fabrikam" }] });
    expect(await find("nothing", "")).toMatchObject({ status: "failed", reason: "noTable" });
});
