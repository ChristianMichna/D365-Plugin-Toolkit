/** The helper as the file in which Dataverse takes solutions. */
import { strToU8, zipSync } from "fflate";
import { LISTENER } from "./listening";
import { toBase64 } from "./wire";

const NAME = "PluginToolkit.Helper";
const ASSEMBLY_ID = "8e1d6c52-3b8f-4c0e-9f57-2a6f0b9d7c11";
/** The plug-in behind the Custom API. */
const TYPE_ID = "8e1d6c52-3b8f-4c0e-9f57-2a6f0b9d7c12";
const PLUGINS = { "PluginToolkit.RunApi": TYPE_ID, [LISTENER]: "8e1d6c52-3b8f-4c0e-9f57-2a6f0b9d7c13" };
/** Of helper/Helper/PluginToolkit.snk. */
const KEY_TOKEN = "7bdd879f262489e1";
const TITLE = "Plugin Toolkit (runs local plug-in builds for a test, Dev environments only)";

const label = (tag: string, text: string) => `<${tag} default="${text}"><label description="${text}" languagecode="1033" /></${tag}>`;

const manifest = (version: string) => `<ImportExportXml version="9.2" SolutionPackageVersion="9.2" languagecode="1033" generatedBy="CrmLive">
<SolutionManifest>
<UniqueName>plugkit_helper</UniqueName>
<LocalizedNames><LocalizedName description="${TITLE}" languagecode="1033" /></LocalizedNames>
<Descriptions />
<Version>${version}</Version>
<Managed>1</Managed>
<Publisher>
<UniqueName>plugkit</UniqueName>
<LocalizedNames><LocalizedName description="Plugin Toolkit" languagecode="1033" /></LocalizedNames>
<Descriptions />
<EMailAddress />
<SupportingWebsiteUrl />
<CustomizationPrefix>plugkit</CustomizationPrefix>
<CustomizationOptionValuePrefix>47120</CustomizationOptionValuePrefix>
<Addresses />
</Publisher>
<RootComponents><RootComponent type="91" id="{${ASSEMBLY_ID}}" schemaName="${NAME}, Version=${version}, Culture=neutral, PublicKeyToken=${KEY_TOKEN}" behavior="0" /></RootComponents>
<MissingDependencies />
</SolutionManifest>
</ImportExportXml>`;

const DLL = `PluginAssemblies/PluginToolkitHelper-${ASSEMBLY_ID.toUpperCase()}/PluginToolkitHelper.dll`;

const pluginType =
    (version: string) =>
    ([name, id]: [
        string,
        string,
    ]) => `<PluginType AssemblyQualifiedName="${name}, ${NAME}, Version=${version}, Culture=neutral, PublicKeyToken=${KEY_TOKEN}" PluginTypeId="${id}" Name="${name}">
<FriendlyName>${name}</FriendlyName>
</PluginType>`;

const customizations = (version: string) => `<ImportExportXml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<Entities /><Roles /><Workflows /><FieldSecurityProfiles /><Templates /><EntityMaps /><EntityRelationships /><OrganizationSettings /><optionsets /><CustomControls />
<SolutionPluginAssemblies>
<PluginAssembly FullName="${NAME}, Version=${version}, Culture=neutral, PublicKeyToken=${KEY_TOKEN}" PluginAssemblyId="${ASSEMBLY_ID}" CustomizationLevel="1">
<IsolationMode>2</IsolationMode>
<SourceType>0</SourceType>
<IntroducedVersion>1.0.0.0</IntroducedVersion>
<FileName>/${DLL}</FileName>
<PluginTypes>
${Object.entries(PLUGINS).map(pluginType(version)).join("\n")}
</PluginTypes>
</PluginAssembly>
</SolutionPluginAssemblies>
<EntityDataProviders /><Languages><Language>1033</Language></Languages>
</ImportExportXml>`;

/** Whoever may register a plug-in could run this code anyway, so the helper asks for that privilege. */
const API = `<customapi uniquename="plugkit_Run">
<allowedcustomprocessingsteptype>0</allowedcustomprocessingsteptype>
<bindingtype>0</bindingtype>
${label("description", "Runs a local build for the D365 Plugin Toolkit.")}
${label("displayname", "Plugin Toolkit: run a build")}
<executeprivilegename>prvCreatePluginAssembly</executeprivilegename>
<iscustomizable>0</iscustomizable>
<isfunction>0</isfunction>
<isprivate>1</isprivate>
<name>plugkit_Run</name>
<plugintypeid><plugintypeexportkey>${TYPE_ID}</plugintypeexportkey></plugintypeid>
<workflowsdkstepenabled>0</workflowsdkstepenabled>
</customapi>`;

const field = (tag: string, name: string, more = "") => `<${tag} uniquename="${name}">
${label("description", name)}
${label("displayname", name)}
<iscustomizable>0</iscustomizable>
${more}<name>${name}</name>
<type>10</type>
</${tag}>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/octet-stream" /><Default Extension="dll" ContentType="application/octet-stream" /></Types>`;

/** @param dll In Base64, like the answer. */
export function packageFile(dll: string, version: string): string {
    const texts = {
        "solution.xml": manifest(version),
        "customizations.xml": customizations(version),
        "customapis/plugkit_Run/customapi.xml": API,
        "customapis/plugkit_Run/customapirequestparameters/Request/customapirequestparameter.xml": field(
            "customapirequestparameter",
            "Request",
            "<isoptional>0</isoptional>\n",
        ),
        "customapis/plugkit_Run/customapiresponseproperties/Answer/customapiresponseproperty.xml": field("customapiresponseproperty", "Answer"),
        "[Content_Types].xml": CONTENT_TYPES,
    };
    const files = Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, strToU8(text)]));
    return toBase64(zipSync({ ...files, [DLL]: strToU8(atob(dll), true) }));
}
