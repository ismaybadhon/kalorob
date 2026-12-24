// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Adds the icon, version information and an application manifest to the Go-built exe.
const fs = require('fs');
const ResEdit = require('resedit');

const [, , input, output, version = '1.0.0'] = process.argv;
const exe = ResEdit.NtExecutable.from(fs.readFileSync(input), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);

const ico = ResEdit.Data.IconFile.from(fs.readFileSync(__dirname + '/icon.ico'));
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data));

const [a, b, c] = version.split('.').map(Number);
const vi = ResEdit.Resource.VersionInfo.createEmpty();
vi.setFileVersion(a, b, c, 0, 1033);
vi.setProductVersion(a, b, c, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, {
  CompanyName: 'Md Ismay Azam Badhon',
  FileDescription: 'Kalorob - Bangla and English meeting recorder and transcription',
  FileVersion: version,
  InternalName: 'Kalorob',
  LegalCopyright: 'Made by Md Ismay Azam Badhon with Claude. GNU GPL 3.0',
  OriginalFilename: 'Kalorob.exe',
  ProductName: 'Kalorob',
  ProductVersion: version,
});
vi.outputToResourceEntries(res.entries);

const manifest = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="Kalorob" version="${a}.${b}.${c}.0" processorArchitecture="amd64"/>
  <description>Kalorob meeting recorder and transcription</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
      <supportedOS Id="{1f676c76-80e1-4239-95bb-83d0f6d0da78}"/>
      <supportedOS Id="{4a2f28e3-53b9-4441-ba9c-d69d4a4a6e38}"/>
      <supportedOS Id="{35138b9a-5d96-4fbd-8e2d-a2440225f93a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2, PerMonitor</dpiAwareness>
    </windowsSettings>
  </application>
</assembly>
`;
res.entries.push({ type: 24, id: 1, lang: 1033, codepage: 0, bin: new TextEncoder().encode(manifest).buffer });

res.outputResource(exe);
fs.writeFileSync(output, Buffer.from(exe.generate()));
console.log('resources written to', output);
