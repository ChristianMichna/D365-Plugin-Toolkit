/** A small company with one plug-in project, for `npm run dev` and the tests. The recordings are real ones, see helper/Tests/DemoTests.cs. */
import type { Input } from "../../core/helper";
import { readCall } from "../../core/recordedCall";
import { targetOf } from "../../core/steps";
import approve from "../../../helper/Samples/Sales/ApproveOpportunity.cs?raw";
import cleanPhoneCode from "../../../helper/Samples/Sales/CleanPhone.cs?raw";
import corrected from "../../../helper/Samples/Corrected/ApproveOpportunity.cs?raw";
import planVisit from "../../../helper/Samples/Sales/PlanVisit.cs?raw";
import watchAccountCode from "../../../helper/Samples/Sales/WatchAccount.cs?raw";
import pluginBase from "../../../helper/Samples/Sales/PluginBase.cs?raw";
import project from "../../../helper/Samples/Sales/Contoso.Sales.csproj?raw";
import approveRecording from "./demo/approve.json?raw";
import approveCorrected from "./demo/approveCorrected.json?raw";
import approveCrash from "./demo/approveCrash.json?raw";
import cleanPhone from "./demo/cleanPhone.json?raw";
import cleanPhoneOther from "./demo/cleanPhoneOther.json?raw";
import cleanPhoneRefused from "./demo/cleanPhoneRefused.json?raw";
import names from "./demo/names.json?raw";
import planVisitRecording from "./demo/planVisit.json?raw";
import watchDelete from "./demo/watchDelete.json?raw";
import watchName from "./demo/watchName.json?raw";
import watchPhone from "./demo/watchPhone.json?raw";

export const ROOT = "C:\\Source\\Contoso";
const BIN = `${ROOT}\\Sales\\bin\\Debug\\net462`;
const FRAMEWORK = "6f1c2a40-0000-4000-8000-000000009be2";
const SERVICE = "6f1c2a40-0000-4000-8000-000000009be3";
const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";
const ANNA = "11111111-0000-4000-8000-000000000001";
const FABRIKAM = "6f1c2a40-0000-4000-8000-00000000acc1";

export interface FakeFile {
    text: string;
    changedAt: number;
}

interface FakeTable {
    set: string;
    key: string;
    name: string;
    rows: Array<Record<string, string | number>>;
}

/** What a run gets. */
interface Asked {
    message: string;
    inputs: Input[];
    stage: number;
}

/** The parts of an answer that differ: the class, and the record it is for. */
interface FakeRun {
    className: string;
    record: string | null;
    recording: string;
    /** Whether it fits what is asked, besides the record. */
    fits?: (message: string, inputs: Input[]) => boolean;
    /** Makes it say what was asked. */
    adapt?: (recording: string, asked: Asked) => string;
}

const parameter = (uniquename: string, displayname: string, type: number, isoptional = false, logicalentityname: string | null = null) => ({
    uniquename,
    displayname,
    type,
    isoptional,
    logicalentityname,
});

const api = (uniquename: string, displayname: string, typename: string, parameters: Array<ReturnType<typeof parameter>>) => ({
    uniquename,
    displayname,
    bindingtype: 0,
    boundentitylogicalname: null as string | null,
    PluginTypeId: { typename, assemblyname: "Contoso.Sales" },
    CustomAPIRequestParameters: parameters,
});

export const step = (id: string, message: string, table: string, stage: number, others: object = {}) => ({
    sdkmessageprocessingstepid: `6f1c2a40-0000-4000-8000-0000000057${id}`,
    name: `Contoso.Sales.WatchAccount: ${message} of ${table}`,
    stage,
    mode: 0,
    statecode: 0,
    ismanaged: false,
    enablepluginprofiler: false,
    filteringattributes: null as string | null,
    configuration: null as string | null,
    _impersonatinguserid_value: null,
    plugintypeid: { typename: "Contoso.Sales.WatchAccount", assemblyname: "Contoso.Sales" },
    sdkmessageid: { name: message },
    sdkmessagefilterid: { primaryobjecttypecode: table } as { primaryobjecttypecode: string } | null,
    sdkmessageprocessingstepid_sdkmessageprocessingstepimage: [] as Array<{ entityalias: string; imagetype: number; attributes: string | null }>,
    ...others,
});

/** The recording of another record, which differs only in its name and id. */
const forOther = (recording: string, [id, name]: [string, string], [otherId, otherName]: [string, string]) =>
    recording.replaceAll(id, otherId).replaceAll(name, otherName);

const phoneIn = (inputs: Input[]) => inputs[0]?.items?.find(({ name }) => name === "telephone1")?.value;

const inJson = (text: string) => JSON.stringify(text).slice(1, -1);

/** A column the way the helper writes it. */
const written = ({ type, value, table }: Input): string =>
    value === null ? "null" : type === "String" ? JSON.stringify(value) : type === "EntityReference" ? `${table} ${value}` : value;

/** The recording with the columns the user has entered. @param forms The texts it has in place of the ones on the right. */
function withChanges(recording: string, inputs: Input[], forms: Array<[recorded: string, now: string]> = []): string {
    const columns = inputs[0]?.items ?? [];
    const now = new Map(forms);
    // The column a recording was made with stands before the id in every Target.
    const inTarget = String.raw`\\n( +)(?:telephone1|name): \\"([^"\\]*)\\"(?=\\n +accountid: )`;
    const places = new RegExp([inTarget, ...forms.map(([recorded]) => recorded.replace(/[+/]/g, "\\$&"))].join("|"), "g");
    return recording.replace(places, (found, indent?: string, value?: string) => {
        if (indent === undefined) return inJson(inJson(now.get(found) ?? found));
        return columns
            .map(
                (column) =>
                    `\n${indent}${column.name}: ${written(column.name === "telephone1" ? { ...column, value: now.get(value ?? "") ?? column.value } : column)}`,
            )
            .map(inJson)
            .join("");
    });
}

function watchedPhone(recording: string, { inputs }: Asked): string {
    const phone = phoneIn(inputs) ?? "";
    const tidy = phone.replaceAll(" ", "");
    const changed = withChanges(recording, inputs, [
        ["030 12 34", phone],
        ["0301234", tidy],
    ]);
    // A number that was tidy already is no change of the plug-in.
    return tidy === phone ? changed.replace(/\{"name":"telephone1"[^}]*\}, /, "") : changed;
}

/** What helper/Samples/Sales/CleanPhone.cs makes of a phone number. */
const digitsIn = (phone: string) => phone.replace(/\D/g, "");
const clean = (phone: string) => digitsIn(phone).replace(/^0?/, (zero) => (zero ? "+49" : "+"));

/** For every table, message and stage, because the user says what the class is for. */
function cleanedPhone(_: string, { inputs, message, stage }: Asked): string {
    const entered = phoneIn(inputs) ?? "";
    const phone = entered.trim() ? entered : null;
    const [number, recording] = phone === null ? ["", cleanPhoneOther] : clean(phone).startsWith("+49900") ? ["0900", cleanPhoneRefused] : ["0176", cleanPhone];
    const recorded = `${number} / 123-45`;
    const forms: Array<[string, string]> =
        phone === null
            ? []
            : [
                  [recorded, phone],
                  [clean(recorded), clean(phone)],
                  [digitsIn(recorded), digitsIn(phone)],
              ];
    const { table = "account", value } = inputs[0] ?? {};
    return withChanges(recording, inputs, forms)
        .replaceAll("message: Update", `message: ${message}`)
        .replaceAll("stage: 20", `stage: ${stage}`)
        .replaceAll(CONTOSO, value ?? "6f1c2a40-0000-4000-8000-00000000acc9")
        .replaceAll("account ", `${table} `)
        .replaceAll("accountid", `${table}id`);
}

export function demoWorld() {
    const built = new Date();
    built.setMinutes(built.getMinutes() - 4, 0, 0);
    const old = { changedAt: built.getTime() - 3_600_000 };
    const fresh = { changedAt: built.getTime() };
    const files = new Map<string, FakeFile>(
        Object.entries({
            [`${ROOT}\\Contoso.sln`]: { text: "", ...old },
            [`${ROOT}\\Sales\\Contoso.Sales.csproj`]: { text: project, ...old },
            [`${ROOT}\\Sales\\ApproveOpportunity.cs`]: { text: approve, ...old },
            [`${ROOT}\\Sales\\CleanPhone.cs`]: { text: cleanPhoneCode, ...old },
            [`${ROOT}\\Sales\\PlanVisit.cs`]: { text: planVisit, ...old },
            [`${ROOT}\\Sales\\PluginBase.cs`]: { text: pluginBase, ...old },
            [`${ROOT}\\Sales\\WatchAccount.cs`]: { text: watchAccountCode, ...old },
            [`${BIN}\\Contoso.Sales.dll`]: { text: "Contoso.Sales", ...fresh },
            [`${BIN}\\Contoso.Sales.pdb`]: { text: "symbols", ...fresh },
            [`${BIN}\\Contoso.Pricing.dll`]: { text: "Contoso.Pricing", ...fresh },
            [`${BIN}\\Microsoft.Crm.Sdk.Proxy.dll`]: { text: "Microsoft.Crm.Sdk.Proxy", ...old },
            [`${BIN}\\Microsoft.Xrm.Sdk.dll`]: { text: "Microsoft.Xrm.Sdk", ...old },
            [`${BIN}\\Newtonsoft.Json.dll`]: { text: "Newtonsoft.Json", ...old },
            [`${ROOT}\\Pricing\\Contoso.Pricing.csproj`]: { text: `<Project Sdk="Microsoft.NET.Sdk"></Project>`, ...old },
            [`${ROOT}\\Tests\\Contoso.Sales.Tests.csproj`]: {
                text: `<PackageReference Include="xunit" /><PackageReference Include="Microsoft.CrmSdk.CoreAssemblies" />`,
                ...old,
            },
        }),
    );
    const tables: Record<string, FakeTable> = {
        opportunity: {
            set: "opportunities",
            key: "opportunityid",
            name: "name",
            rows: [
                { opportunityid: FRAMEWORK, name: "Framework 2027" },
                { opportunityid: SERVICE, name: "Service contract" },
            ],
        },
        account: {
            set: "accounts",
            key: "accountid",
            name: "name",
            rows: [
                {
                    accountid: CONTOSO,
                    name: "Contoso",
                    telephone1: "030 99",
                    revenue: 1500000,
                    statuscode: 1,
                    "statuscode@OData.Community.Display.V1.FormattedValue": "Active",
                    _ownerid_value: ANNA,
                    "_ownerid_value@OData.Community.Display.V1.FormattedValue": "Anna Berger",
                    "_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname": "systemuser",
                },
                { accountid: FABRIKAM, name: "Fabrikam", telephone1: "089 55" },
            ],
        },
    };
    const people = (set: string, key: string, names: string[]): FakeTable => ({
        set,
        key,
        name: "fullname",
        rows: names.map((fullname, index) => ({ [key]: `11111111-0000-4000-8000-00000000000${index + 1}`, fullname })),
    });
    tables.systemuser = people("systemusers", "systemuserid", ["Anna Berger", "Ben Vogt"]);
    for (const name of ["lead", "phonecall", "task"])
        tables[name] = { set: `${name}s`, key: name === "lead" ? "leadid" : "activityid", name: "subject", rows: [] };
    tables.contact = people("contacts", "contactid", ["Clara Lang", "David Roth"]);
    const watched = (record: string): FakeRun[] => {
        const own = (recording: string) =>
            record === CONTOSO ? recording : forOther(recording, [CONTOSO, 'Contoso\\"'], [FABRIKAM, 'Fabrikam\\"']).replaceAll("030 99", "089 55");
        const run = { className: "Contoso.Sales.WatchAccount", record };
        return [
            { ...run, recording: own(watchDelete), fits: (message) => message === "Delete" },
            { ...run, recording: own(watchPhone), fits: (_, inputs) => Boolean(phoneIn(inputs)), adapt: watchedPhone },
            { ...run, recording: own(watchName), adapt: (recording, { inputs }) => withChanges(recording, inputs) },
        ];
    };
    const runs: FakeRun[] = [
        { className: "Contoso.Sales.ApproveOpportunity", record: FRAMEWORK, recording: approveCrash },
        {
            className: "Contoso.Sales.ApproveOpportunity",
            record: SERVICE,
            recording: forOther(approveRecording, [FRAMEWORK, "Framework 2027"], [SERVICE, "Service contract"]),
        },
        ...[CONTOSO, FABRIKAM].flatMap((record) => watched(record)),
        // A new record has no id.
        { className: "Contoso.Sales.WatchAccount", record: null, recording: watchName, adapt: (recording, { inputs }) => withChanges(recording, inputs) },
        { className: "Contoso.Sales.CleanPhone", record: null, recording: cleanPhone, fits: (message) => message !== "Delete", adapt: cleanedPhone },
        { className: "Contoso.Sales.PlanVisit", record: CONTOSO, recording: planVisitRecording },
        { className: "Contoso.Sales.PlanVisit", record: FABRIKAM, recording: forOther(planVisitRecording, [CONTOSO, 'Contoso\\"'], [FABRIKAM, 'Fabrikam\\"']) },
    ];
    return {
        environment: { id: "contoso", address: "https://contoso.example", name: "Contoso", stage: "Dev" },
        /** The version of the helper that is there. */
        helper: null as string | null,
        files,
        tables,
        customApis: [
            api("con_ApproveOpportunity", "Approve opportunity", "Contoso.Sales.ApproveOpportunity", [
                parameter("Target", "Opportunity", 5, false, "opportunity"),
                parameter("Comment", "Comment", 10, true),
            ]),
            api("con_PlanVisit", "Plan visit", "Contoso.Sales.PlanVisit", [parameter("Account", "Account", 5, false, "account")]),
        ],
        steps: [
            step("e0", "Update", "account", 20, {
                filteringattributes: "name,telephone1",
                sdkmessageprocessingstepid_sdkmessageprocessingstepimage: [{ entityalias: "before", imagetype: 0, attributes: "name,telephone1" }],
            }),
            step("e1", "Delete", "account", 20, {
                sdkmessageprocessingstepid_sdkmessageprocessingstepimage: [{ entityalias: "before", imagetype: 0, attributes: null }],
            }),
        ],
        /** Of the whole environment: 0 for nothing, 1 for errors, 2 for everything. */
        plugintracelogsetting: 0,
        /** The calls of plug-ins Dataverse has logged. */
        log: [] as Array<Record<string, string | number | null>>,
        /** Those of the step of the helper that listens. */
        notes: [] as Array<Record<string, string>>,
        /** Dataverse takes its time to log a call. */
        logsAfterMs: 0,
        /** The environment forbids files like the notes of the helper. */
        refusesNotes: false,
        messages: ["Assign", "Create", "Delete", "SetState", "Update"].map((name) => ({ name })),
        /** Columns no later change can set. */
        onlyForNew: ["accountid", "createdby", "createdon", "modifiedby", "modifiedon", "versionnumber"],
        /** By the name of the column. Every other one is a text. */
        types: {
            accountid: "Uniqueidentifier",
            birthdate: "DateTime",
            createdon: "DateTime",
            lastonholdtime: "DateTime",
            ownerid: "Owner",
            primarycontactid: "Lookup",
            revenue: "Money",
            statuscode: "Status",
        } as Record<string, string>,
        /** How a date is kept. Every other one is a moment, shown in the time zone of the user. */
        behaviors: { birthdate: "DateOnly" } as Record<string, string>,
        lookups: { ownerid: ["systemuser", "team"], primarycontactid: ["contact"] } as Record<string, string[]>,
        /** What the metadata says about the tables the code in `names` is for. */
        columns: {
            account: [
                "accountid",
                "createdby",
                "createdon",
                "modifiedby",
                "modifiedon",
                "name",
                "ownerid",
                "primarycontactid",
                "revenue",
                "statuscode",
                "telephone1",
                "versionnumber",
            ],
            contact: ["birthdate", "contactid", "createdon", "emailaddress1", "fullname", "lastname", "lastonholdtime", "parentcustomerid", "statecode"],
            opportunity: ["opportunityid", "name", "estimatedvalue"],
            phonecall: ["activityid", "phonenumber", "subject"],
            task: ["activityid", "regardingobjectid", "subject", "subcategory"],
            lead: ["leadid", "telephone1"],
        } as Record<string, string[]>,
        /** What the helper finds in the code (helper/Samples/Sales/Names.cs). */
        names,
        /** By the DLL. */
        classes: {
            "Contoso.Sales": ["Contoso.Sales.ApproveOpportunity", "Contoso.Sales.CleanPhone", "Contoso.Sales.PlanVisit", "Contoso.Sales.WatchAccount"],
        } as Record<string, string[]>,
        needs: ["Contoso.Pricing"],
        runs,
        /** What the helper was asked to run. */
        asked: [] as unknown[],
        /** Whether the user corrects ApproveOpportunity soon after it has failed. */
        isCorrected: false,
        /** After what time somebody in the app sets off a step that is recorded. Null for never. */
        clicksAfterMs: null as number | null,
        /** What PPTB asks before it starts the program on the computer of the user. */
        consent: () => Promise.resolve(),
        /** What PPTB does before it ends that program. */
        beforeStop: () => Promise.resolve(),
        /** So that a person sees that something is going on. */
        delayMs: 0,
    };
}

export type FakeWorld = ReturnType<typeof demoWorld>;

/** What a call holds, in the way Dataverse writes it down. The inputs are in there as only the demo reads them. */
function inFields(fields: Array<[field: number, value: string | number]>): string {
    const number = (value: number): string =>
        value < 128 ? String.fromCharCode(value) : String.fromCharCode((value % 128) + 128) + number(Math.floor(value / 128));
    return fields
        .map(([field, value]) => (typeof value === "number" ? number(field * 8) + number(value) : number(field * 8 + 2) + number(value.length) + value))
        .join("");
}

const INPUTS = /<inputs>(.*)<\/inputs>/;
export const inCall = (recorded: string): { message: string; inputs: Input[] } => ({
    message: readCall(recorded).message,
    inputs: JSON.parse(INPUTS.exec(atob(recorded))?.[1] ?? "[]") as Input[],
});

export const writtenCall = (
    message: string,
    inputs: Partial<Input>[],
    { save = "", table = "none", depth = 1, isOfTrial = false, isAsync = false, request = crypto.randomUUID() } = {},
): string =>
    btoa(
        inFields([
            [5, save],
            [9, CONTOSO],
            // An asynchronous step has a system job of its own.
            ...(isAsync ? ([[1, 1]] satisfies [number, number][]) : []),
            [12, isAsync ? crypto.randomUUID() : request],
            [17, `<inputs>${JSON.stringify(inputs)}</inputs>`],
            [19, request],
            [20, table],
            [21, message],
            [22, depth],
            ...(isOfTrial ? [[27, inFields([[21, "plugkit_Run"]])] satisfies [number, string]] : []),
        ]),
    );

const PHONE = "030 12 34";

/**
 * Somebody sets the step off in the app, for the account Contoso. The step of the helper hears it at once, but Dataverse takes that back when the change
 * is refused.
 * @param changedTo What another plug-in makes of the phone after the step of the helper, and before the step.
 */
export function click(
    world: FakeWorld,
    id: string,
    error: string | null = null,
    { save = crypto.randomUUID(), depth = 1, isOfTrial = false, isAsync = false, changedTo = PHONE } = {},
) {
    const { steps, notes } = world;
    const step = steps.find(({ sdkmessageprocessingstepid }) => sdkmessageprocessingstepid === id);
    if (!step) return;
    const { name: message } = step.sdkmessageid;
    const table = step.sdkmessagefilterid?.primaryobjecttypecode ?? "account";
    const request = crypto.randomUUID();
    const written = (value: string) =>
        writtenCall(message, targetOf(message, table, CONTOSO, [{ name: "telephone1", type: "String", value }]), {
            save,
            table,
            depth,
            isOfTrial,
            isAsync,
            request,
        });
    const now = new Date().toISOString();
    if ((error === null || isAsync) && !isOfTrial)
        for (const { sdkmessageprocessingstepid: listener } of steps.filter(({ configuration }) => configuration === id))
            notes.push({ annotationid: crypto.randomUUID(), subject: `plugkit_call ${listener}`, createdon: now, documentbody: written(PHONE) });
    const log = () => {
        if (world.plugintracelogsetting !== 2) return;
        world.log.push({
            plugintracelogid: crypto.randomUUID(),
            pluginstepid: id,
            exceptiondetails: error && `System.ServiceModel.FaultException\`1[Microsoft.Xrm.Sdk.OrganizationServiceFault]: ${error}\nDetail: …`,
            createdon: now,
            performanceexecutionstarttime: now,
            profile: step.enablepluginprofiler ? written(changedTo) : null,
        });
    };
    if (world.logsAfterMs) setTimeout(log, world.logsAfterMs);
    else log();
}

/** The user corrects the line at which ApproveOpportunity fails, and builds again. */
export function correct({ files, runs }: FakeWorld) {
    const now = Date.now();
    files.set(`${ROOT}\\Sales\\ApproveOpportunity.cs`, { text: corrected, changedAt: now - 1000 });
    for (const [path, file] of files) if (path.startsWith(`${BIN}\\Contoso.Sales.`)) file.changedAt = now;
    for (const run of runs) if (run.className.endsWith("ApproveOpportunity") && run.record === FRAMEWORK) run.recording = approveCorrected;
}
