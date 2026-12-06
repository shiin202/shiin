const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { gzipSync } = require('node:zlib');

const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const powershell = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const scriptFile = path.join(__dirname, 'windows.ps1');
const modulePath = path.join(system32, 'WindowsPowerShell', 'v1.0', 'Modules');
const encoded = script => Buffer.from(script, 'utf16le').toString('base64');

function run(executable, args, { input, signal, timeout = 55000, max = 6 * 1024 * 1024 } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PSModulePath: modulePath } });
    const output = [], errors = [];
    let received = 0, stderr = 0, failure;
    const timer = setTimeout(() => { failure = Error('O Windows não respondeu dentro do limite.'); child.kill(); }, timeout);
    child.stdout.on('data', chunk => {
      received += chunk.length;
      if (received > max) { failure = Error('A consulta excedeu o limite de resultados.'); child.kill(); }
      else output.push(chunk);
    });
    child.stderr.on('data', chunk => { if ((stderr += chunk.length) < 16384) errors.push(chunk); });
    child.stdin.on('error', () => {});
    child.on('error', error => { failure = error; });
    child.on('close', code => {
      clearTimeout(timer);
      if (signal?.aborted) return reject(signal.reason);
      if (failure || code !== 0) return reject(failure || Error(Buffer.concat(errors).toString('utf8').trim().slice(0, 600) || 'Operação recusada pelo Windows.'));
      resolve(Buffer.concat(output).toString('utf8').trim());
    });
    child.stdin.end(input);
  });
}

async function windows(action, data = {}, options) {
  if (process.platform !== 'win32') throw Error('A Central de Segurança usa os serviços do Windows 10 e 11.');
  // Only this packaged script is compiled. Renderer and operating-system data stay JSON arguments.
  const script = await fs.readFile(scriptFile, 'utf8');
  const payload = { script, input: { ...data, action } };
  if (options?.elevate) return elevatedWindows(payload, options);
  const prelude = '$ErrorActionPreference="Stop"; [Console]::InputEncoding=[Text.Encoding]::UTF8; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference="SilentlyContinue"; $r=ConvertFrom-Json ([Console]::In.ReadToEnd()); try { & ([ScriptBlock]::Create($r.script)) $r.input } catch { [Console]::Error.WriteLine($_.Exception.Message); [Console]::Error.WriteLine($_.FullyQualifiedErrorId); exit 1 }';
  const result = await run(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(prelude)], {
    ...options, input: JSON.stringify(payload)
  });
  return JSON.parse(result.replace(/^\uFEFF/, ''));
}

async function elevatedWindows(payload, options) {
  const { target } = await require('./files').localItem(require('node:os').tmpdir());
  const responsePath = path.join(target, 'shiin-sec-' + randomBytes(24).toString('hex') + '.json');
  const packet = gzipSync(Buffer.from(JSON.stringify({ ...payload, responsePath }))).toString('base64');
  const worker = `$ErrorActionPreference='Stop'; $env:PSModulePath=Join-Path $PSHOME 'Modules'; $z=[IO.Compression.GZipStream]::new([IO.MemoryStream]::new([Convert]::FromBase64String('${packet}')),[IO.Compression.CompressionMode]::Decompress); $reader=[IO.StreamReader]::new($z,[Text.Encoding]::UTF8); $job=ConvertFrom-Json ($reader.ReadToEnd()); $reader.Dispose(); try {$value=& ([ScriptBlock]::Create($job.script)) $job.input; $out=@{value=$value}} catch {$out=@{error=$_.Exception.Message}}; $base=Split-Path -LiteralPath $job.responsePath; while($base) { if ((Get-Item -LiteralPath $base -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Diretório de retorno inválido.' }; $base=Split-Path -LiteralPath $base }; $file=[IO.File]::Open($job.responsePath,[IO.FileMode]::CreateNew); try {$writer=[IO.StreamWriter]::new($file,[Text.UTF8Encoding]::new($false)); $writer.Write((ConvertTo-Json -InputObject $out -Depth 4 -Compress)); $writer.Flush()} finally {$file.Dispose()}`;
  const launch = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $p=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded(worker)}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`;
  try {
    await run(powershell, ['-NoProfile','-NonInteractive','-Command',launch], { timeout:options.timeout || 180000 });
    const reply = JSON.parse(await fs.readFile(responsePath, 'utf8'));
    if (reply.error) throw Error(reply.error);
    return JSON.parse(reply.value);
  } finally { await fs.unlink(responsePath).catch(() => {}); }
}

async function listArchive(file, signal) {
  const response = await run(path.join(system32, 'tar.exe'), ['-t', '-f', file], { signal, max: 128 * 1024, timeout: 10000 });
  const names = response.split(/\r?\n/).filter(Boolean);
  const { archivePath, executable } = require('./files');
  const signals = names.filter(archivePath).slice(0, 8).map(name => ({ text: 'Caminho de extração inseguro: ' + name.slice(0, 300), score: 4 }));
  return { signals, count: names.length, entries: names.filter(name => executable.has(path.extname(name).toLowerCase())).slice(0, 70), note: 'RAR e 7Z: nomes do índice examinados pelo leitor do Windows. Conteúdo interno não descompactado.' };
}

function section(parts, name, fallback) {
  const item = parts?.[name];
  const value = item?.ok ? (item.value ?? fallback) : fallback;
  return Array.isArray(fallback) && !Array.isArray(value) ? [value] : value;
}

function errors(parts) {
  return Object.entries(parts || {}).filter(([, part]) => !part.ok).map(([name, part]) => ({ component: name, detail: part.error }));
}

module.exports = { windows, listArchive, section, errors };
