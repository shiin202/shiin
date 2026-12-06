// A interface abre com as permissões atuais. As ações administrativas pedem elevação quando necessário.
const fs = require('fs');
const ResEdit = require('resedit');
const exePath = process.argv[2] || 'dist/win-unpacked/Shiin.exe';
const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const man = res.entries.find(e => e.type === 24);
if (!man) throw new Error('Manifesto não encontrado no .exe');
let xml = Buffer.from(man.bin).toString('utf8');
if (/requestedExecutionLevel/.test(xml)) {
  xml = xml.replace(/(<requestedExecutionLevel\b[^>]*\blevel=")[^"]*/, '$1asInvoker');
} else {
  const trust = '<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>';
  xml = xml.replace(/<\/assembly>\s*$/, trust + '</assembly>');
}
man.bin = new Uint8Array(Buffer.from(xml, 'utf8')).buffer;
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log('Manifesto: asInvoker gravado em', exePath);
