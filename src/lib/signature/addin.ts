import { appBaseUrl } from "@/lib/carrierRates/token";

// Whose addresses the add-in answers for (comma separated in SIGNATURE_DOMAINS; the company domain by default).
export function signatureDomains(): string[] {
  return (process.env.SIGNATURE_DOMAINS ?? "harvestbestinc.com").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
}

export function allowedSignatureDomain(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return signatureDomains().includes(domain);
}

export function addinBase(): string {
  return appBaseUrl();
}

// Bump when the manifest changes - the admin center treats a higher version as an update.
export const ADDIN_VERSION = "1.0.0.0";
export const ADDIN_ID = "6b8c2d3e-4f5a-4b1c-9d2e-7a8b9c0d1e2f";

// The add-in's manifest (the "add-in only" XML kind - the only one phones and Mac accept). Event-based: Outlook runs
// onNewMessageComposeHandler whenever a message is started (new, reply, forward) in web, new + classic Outlook, Mac
// and the Android / iOS apps. The ribbon button "Insert signature" is a manual fallback on desktop and web.
export function buildManifest(base: string): string {
  const js = `${base}/api/signature/launchevent.js`;
  const html = `${base}/api/signature/commands.html`;
  const icon = (n: number) => `${base}/icons/sig-${n}.png`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0" xmlns:mailappor="http://schemas.microsoft.com/office/mailappversionoverrides/1.0" xsi:type="MailApp">
  <Id>${ADDIN_ID}</Id>
  <Version>${ADDIN_VERSION}</Version>
  <ProviderName>Harvest Best Inc.</ProviderName>
  <DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="HBI Email Signature"/>
  <Description DefaultValue="Adds your Harvest Best email signature to every new message, reply and forward - on your computer and your phone."/>
  <IconUrl DefaultValue="${icon(64)}"/>
  <HighResolutionIconUrl DefaultValue="${icon(128)}"/>
  <SupportUrl DefaultValue="${base}"/>
  <AppDomains>
    <AppDomain>${base}</AppDomain>
  </AppDomains>
  <Hosts>
    <Host Name="Mailbox"/>
  </Hosts>
  <Requirements>
    <Sets>
      <Set Name="Mailbox" MinVersion="1.1"/>
    </Sets>
  </Requirements>
  <FormSettings>
    <Form xsi:type="ItemRead">
      <DesktopSettings>
        <SourceLocation DefaultValue="${html}"/>
        <RequestedHeight>250</RequestedHeight>
      </DesktopSettings>
    </Form>
    <Form xsi:type="ItemEdit">
      <DesktopSettings>
        <SourceLocation DefaultValue="${html}"/>
      </DesktopSettings>
    </Form>
  </FormSettings>
  <Permissions>ReadWriteItem</Permissions>
  <Rule xsi:type="RuleCollection" Mode="Or">
    <Rule xsi:type="ItemIs" ItemType="Message" FormType="Edit"/>
  </Rule>
  <DisableEntityHighlighting>false</DisableEntityHighlighting>
  <VersionOverrides xmlns="http://schemas.microsoft.com/office/mailappversionoverrides" xsi:type="VersionOverridesV1_0">
    <VersionOverrides xmlns="http://schemas.microsoft.com/office/mailappversionoverrides/1.1" xsi:type="VersionOverridesV1_1">
      <Requirements>
        <bt:Sets DefaultMinVersion="1.5">
          <bt:Set Name="Mailbox"/>
        </bt:Sets>
      </Requirements>
      <Hosts>
        <Host xsi:type="MailHost">
          <Runtimes>
            <Runtime resid="WebViewRuntime.Url">
              <Override type="javascript" resid="JSRuntime.Url"/>
            </Runtime>
          </Runtimes>
          <DesktopFormFactor>
            <FunctionFile resid="Commands.Url"/>
            <ExtensionPoint xsi:type="MessageComposeCommandSurface">
              <OfficeTab id="TabDefault">
                <Group id="hbiSignatureGroup">
                  <Label resid="GroupLabel"/>
                  <Control xsi:type="Button" id="hbiInsertSignature">
                    <Label resid="InsertButton.Label"/>
                    <Supertip>
                      <Title resid="InsertButton.Label"/>
                      <Description resid="InsertButton.Tooltip"/>
                    </Supertip>
                    <Icon>
                      <bt:Image size="16" resid="Icon.16x16"/>
                      <bt:Image size="32" resid="Icon.32x32"/>
                      <bt:Image size="80" resid="Icon.80x80"/>
                    </Icon>
                    <Action xsi:type="ExecuteFunction">
                      <FunctionName>insertSignature</FunctionName>
                    </Action>
                  </Control>
                </Group>
              </OfficeTab>
            </ExtensionPoint>
            <ExtensionPoint xsi:type="LaunchEvent">
              <LaunchEvents>
                <LaunchEvent Type="OnNewMessageCompose" FunctionName="onNewMessageComposeHandler"/>
              </LaunchEvents>
              <SourceLocation resid="WebViewRuntime.Url"/>
            </ExtensionPoint>
          </DesktopFormFactor>
          <MobileFormFactor>
            <ExtensionPoint xsi:type="LaunchEvent">
              <LaunchEvents>
                <LaunchEvent Type="OnNewMessageCompose" FunctionName="onNewMessageComposeHandler"/>
              </LaunchEvents>
              <SourceLocation resid="WebViewRuntime.Url"/>
            </ExtensionPoint>
          </MobileFormFactor>
        </Host>
      </Hosts>
      <Resources>
        <bt:Images>
          <bt:Image id="Icon.16x16" DefaultValue="${icon(16)}"/>
          <bt:Image id="Icon.32x32" DefaultValue="${icon(32)}"/>
          <bt:Image id="Icon.80x80" DefaultValue="${icon(80)}"/>
        </bt:Images>
        <bt:Urls>
          <bt:Url id="Commands.Url" DefaultValue="${html}"/>
          <bt:Url id="WebViewRuntime.Url" DefaultValue="${html}"/>
          <bt:Url id="JSRuntime.Url" DefaultValue="${js}"/>
        </bt:Urls>
        <bt:ShortStrings>
          <bt:String id="GroupLabel" DefaultValue="HBI Signature"/>
          <bt:String id="InsertButton.Label" DefaultValue="Insert signature"/>
        </bt:ShortStrings>
        <bt:LongStrings>
          <bt:String id="InsertButton.Tooltip" DefaultValue="Adds (or refreshes) your Harvest Best email signature."/>
        </bt:LongStrings>
      </Resources>
    </VersionOverrides>
  </VersionOverrides>
</OfficeApp>
`;
}

// The add-in's script. Plain ES5 on purpose: classic Outlook for Windows runs it in a bare JavaScript runtime (no
// modules, no DOM) and phones cap a run at 60 seconds, so every path ends in event.completed() and a failed lookup
// just means no signature this time - it never blocks the message.
export function buildLaunchEventJs(base: string): string {
  return `/* HBI Email Signature - served by HOPS. Do not edit here: change the design in HOPS > Marketing > Email Signatures. */
var HBI_BASE = ${JSON.stringify(base)};

function hbiGetSender(item, cb) {
  var fallback = function () {
    var p = Office.context.mailbox.userProfile;
    cb(p && p.emailAddress ? { email: p.emailAddress, name: p.displayName || "" } : null);
  };
  try {
    if (item && item.from && item.from.getAsync) {
      item.from.getAsync(function (r) {
        if (r.status === Office.AsyncResultStatus.Succeeded && r.value && r.value.emailAddress) cb({ email: r.value.emailAddress, name: r.value.displayName || "" });
        else fallback();
      });
      return;
    }
  } catch (e) {}
  fallback();
}

function hbiGetComposeType(item, cb) {
  try {
    if (item && item.getComposeTypeAsync) {
      item.getComposeTypeAsync(function (r) {
        var t = r.status === Office.AsyncResultStatus.Succeeded && r.value ? r.value.composeType : "newMail";
        cb(t === "reply" || t === "forward" ? t : "new");
      });
      return;
    }
  } catch (e) {}
  cb("new");
}

function hbiFetchSignature(sender, compose, cb) {
  var xhr = new XMLHttpRequest();
  xhr.open("GET", HBI_BASE + "/api/signature?email=" + encodeURIComponent(sender.email) + "&name=" + encodeURIComponent(sender.name) + "&compose=" + compose);
  xhr.timeout = 25000;
  xhr.onload = function () {
    try {
      var j = JSON.parse(xhr.responseText);
      cb(j && typeof j.html === "string" ? j.html : "");
    } catch (e) {
      cb("");
    }
  };
  xhr.onerror = function () { cb(""); };
  xhr.ontimeout = function () { cb(""); };
  xhr.send();
}

function hbiRun(event) {
  var item = Office.context.mailbox.item;
  var finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    try { if (event && event.completed) event.completed(); } catch (e) {}
  }
  try {
    hbiGetSender(item, function (sender) {
      if (!sender) return finish();
      hbiGetComposeType(item, function (compose) {
        hbiFetchSignature(sender, compose, function (html) {
          if (!html) return finish();
          var insert = function () {
            try {
              item.body.setSignatureAsync(html, { coercionType: Office.CoercionType.Html }, function () { finish(); });
            } catch (e) { finish(); }
          };
          // Turn off the signature Outlook itself would add so there is only ever one.
          try {
            if (item.disableClientSignatureAsync) item.disableClientSignatureAsync(function () { insert(); });
            else insert();
          } catch (e) { insert(); }
        });
      });
    });
  } catch (e) {
    finish();
  }
}

function onNewMessageComposeHandler(event) { hbiRun(event); }
function insertSignature(event) { hbiRun(event); }

if (typeof Office !== "undefined" && Office.actions && Office.actions.associate) {
  Office.actions.associate("onNewMessageComposeHandler", onNewMessageComposeHandler);
  Office.actions.associate("insertSignature", insertSignature);
}
`;
}

export function buildCommandsHtml(base: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="X-UA-Compatible" content="IE=Edge" />
    <script type="text/javascript" src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"></script>
    <script type="text/javascript" src="${base}/api/signature/launchevent.js"></script>
  </head>
  <body></body>
</html>
`;
}
