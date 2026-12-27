/** A small company with one plug-in project, for `npm run dev` and the tests. The recordings are real ones, see helper/Tests/DemoTests.cs. */
import approve from "../../../helper/Samples/Sales/ApproveOpportunity.cs?raw";
import planVisit from "../../../helper/Samples/Sales/PlanVisit.cs?raw";
import watchAccount from "../../../helper/Samples/Sales/WatchAccount.cs?raw";
import pluginBase from "../../../helper/Samples/Sales/PluginBase.cs?raw";
import project from "../../../helper/Samples/Sales/Contoso.Sales.csproj?raw";
import approveRecording from "./demo/approve.json?raw";
import approveCrash from "./demo/approveCrash.json?raw";
import names from "./demo/names.json?raw";
import planVisitRecording from "./demo/planVisit.json?raw";
import watchAccountRecording from "./demo/watchAccount.json?raw";

export const ROOT = "C:\\Source\\Contoso";
const BIN = `${ROOT}\\Sales\\bin\\Debug\\net462`;
const FRAMEWORK = "6f1c2a40-0000-4000-8000-000000009be2";
const SERVICE = "6f1c2a40-0000-4000-8000-000000009be3";
const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";
const FABRIKAM = "6f1c2a40-0000-4000-8000-00000000acc1";

export interface FakeFile {
    text: string;
    changedAt: number;
}

interface FakeTable {
    set: string;
    key: string;
    name: string;
    rows: Array<Record<string, string>>;
}

/** The parts of an answer that differ: the class, and the record it is for. */
interface FakeRun {
    className: string;
    record: string | null;
    recording: string;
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

const step = (id: string, message: string, table: string, stage: number, others: object = {}) => ({
    sdkmessageprocessingstepid: `6f1c2a40-0000-4000-8000-0000000057${id}`,
    name: `Contoso.Sales.WatchAccount: ${message} of ${table}`,
    stage,
    mode: 0,
    statecode: 0,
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
            [`${ROOT}\\Sales\\PlanVisit.cs`]: { text: planVisit, ...old },
            [`${ROOT}\\Sales\\PluginBase.cs`]: { text: pluginBase, ...old },
            [`${ROOT}\\Sales\\WatchAccount.cs`]: { text: watchAccount, ...old },
            [`${BIN}\\Contoso.Sales.dll`]: { text: "Contoso.Sales", ...fresh },
            [`${BIN}\\Contoso.Sales.pdb`]: { text: "symbols", ...fresh },
            [`${BIN}\\Contoso.Pricing.dll`]: { text: "Contoso.Pricing", ...fresh },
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
                { accountid: CONTOSO, name: "Contoso" },
                { accountid: FABRIKAM, name: "Fabrikam" },
            ],
        },
    };
    const runs: FakeRun[] = [
        { className: "Contoso.Sales.ApproveOpportunity", record: FRAMEWORK, recording: approveCrash },
        {
            className: "Contoso.Sales.ApproveOpportunity",
            record: SERVICE,
            recording: forOther(approveRecording, [FRAMEWORK, "Framework 2027"], [SERVICE, "Service contract"]),
        },
        { className: "Contoso.Sales.WatchAccount", record: null, recording: watchAccountRecording },
        { className: "Contoso.Sales.PlanVisit", record: CONTOSO, recording: planVisitRecording },
        { className: "Contoso.Sales.PlanVisit", record: FABRIKAM, recording: forOther(planVisitRecording, [CONTOSO, "Contoso"], [FABRIKAM, "Fabrikam"]) },
    ];
    return {
        environment: { id: "contoso", name: "Contoso", stage: "Dev" },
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
        messages: ["Assign", "Create", "Delete", "SetState", "Update"].map((name) => ({ name })),
        /** Columns no later change can set. */
        onlyForNew: ["accountid", "createdon"],
        /** By the name of the column. Every other one is a text. */
        types: {
            accountid: "Uniqueidentifier",
            createdon: "DateTime",
            ownerid: "Owner",
            primarycontactid: "Lookup",
            revenue: "Money",
            statuscode: "Status",
        } as Record<string, string>,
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
            contact: ["contactid", "createdon", "emailaddress1", "fullname", "lastname", "parentcustomerid", "statecode"],
            opportunity: ["opportunityid", "name", "estimatedvalue"],
            phonecall: ["activityid", "phonenumber", "subject"],
            task: ["activityid", "regardingobjectid", "subject", "subcategory"],
            lead: ["leadid", "telephone1"],
        } as Record<string, string[]>,
        /** What the helper finds in the code (helper/Samples/Sales/Names.cs). */
        names,
        /** By the DLL. */
        classes: { "Contoso.Sales": ["Contoso.Sales.ApproveOpportunity", "Contoso.Sales.PlanVisit"] } as Record<string, string[]>,
        needs: ["Contoso.Pricing"],
        runs,
        /** What the helper was asked to run. */
        asked: [] as unknown[],
        /** So that a person sees that something is going on. */
        delayMs: 0,
    };
}

export type FakeWorld = ReturnType<typeof demoWorld>;
