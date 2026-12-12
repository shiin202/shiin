// shiin-audio.exe — captura o som do PC EXCETO o do Discord (para o Cinema do Shiin).
// Usa a captura por processo do Windows 10 2004+/11 (process loopback, modo "excluir árvore").
// Sem Discord aberto, exclui o próprio Shiin (PID passado no argumento 1).
// Saída: PCM 16 bits, 48000 Hz, estéreo, no stdout. Mensagens de estado no stderr ("OK ...", "ERRO ...").
// Compilar: zig cc -O2 -target x86_64-windows-gnu native\shiin-audio.c -o src\bin\shiin-audio.exe -lole32
#define COBJMACROS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <fcntl.h>
#include <io.h>
#include <stdio.h>
#include <string.h>

static const GUID IID_AudioClient = {0x1CB9AD4C, 0xDBFA, 0x4c32, {0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2}};
static const GUID IID_CaptureClient = {0xC8ADBD64, 0xE71E, 0x48a0, {0xA4, 0xDE, 0x18, 0x5C, 0x39, 0x5C, 0xD3, 0x17}};
static const GUID IID_Handler = {0x41D949AB, 0x9862, 0x444A, {0x80, 0xF6, 0xC2, 0x61, 0x33, 0x4D, 0xA5, 0xEB}};
static const GUID IID_Agile = {0x94ea2b94, 0xe9cc, 0x49e0, {0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90}};
static const GUID IID_Unknown = {0x00000000, 0x0000, 0x0000, {0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}};

typedef struct { DWORD TargetProcessId; DWORD ProcessLoopbackMode; } LoopbackParams;
typedef struct { DWORD ActivationType; LoopbackParams Loopback; } ActivationParams;
typedef HRESULT (WINAPI *ActivateFn)(LPCWSTR, REFIID, PROPVARIANT *, IActivateAudioInterfaceCompletionHandler *,
                                     IActivateAudioInterfaceAsyncOperation **);

// ---- objeto COM mínimo que recebe o fim da ativação ----
typedef struct { IActivateAudioInterfaceCompletionHandler iface; LONG refs; HANDLE done; } Handler;

static HRESULT STDMETHODCALLTYPE H_Query(IActivateAudioInterfaceCompletionHandler *self, REFIID riid, void **out) {
  if (IsEqualIID(riid, &IID_Unknown) || IsEqualIID(riid, &IID_Handler) || IsEqualIID(riid, &IID_Agile)) {
    *out = self; InterlockedIncrement(&((Handler *)self)->refs); return S_OK;
  }
  *out = NULL; return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE H_AddRef(IActivateAudioInterfaceCompletionHandler *self) { return InterlockedIncrement(&((Handler *)self)->refs); }
static ULONG STDMETHODCALLTYPE H_Release(IActivateAudioInterfaceCompletionHandler *self) { return InterlockedDecrement(&((Handler *)self)->refs); }
static HRESULT STDMETHODCALLTYPE H_Done(IActivateAudioInterfaceCompletionHandler *self, IActivateAudioInterfaceAsyncOperation *op) {
  (void)op; SetEvent(((Handler *)self)->done); return S_OK;
}
static IActivateAudioInterfaceCompletionHandlerVtbl handlerVtbl = { H_Query, H_AddRef, H_Release, H_Done };

static int isDiscord(const char *name) {
  return !_stricmp(name, "Discord.exe") || !_stricmp(name, "DiscordPTB.exe") || !_stricmp(name, "DiscordCanary.exe");
}

// PID do processo "raiz" do Discord (o que não tem outro Discord como pai). 0 se não estiver aberto.
static DWORD discordRoot(void) {
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snap == INVALID_HANDLE_VALUE) return 0;
  static PROCESSENTRY32 list[4096];
  int count = 0;
  PROCESSENTRY32 e; e.dwSize = sizeof e;
  for (BOOL ok = Process32First(snap, &e); ok && count < 4096; ok = Process32Next(snap, &e)) list[count++] = e;
  CloseHandle(snap);
  for (int i = 0; i < count; i++) {
    if (!isDiscord(list[i].szExeFile)) continue;
    int parentIsDiscord = 0;
    for (int j = 0; j < count; j++)
      if (list[j].th32ProcessID == list[i].th32ParentProcessID && isDiscord(list[j].szExeFile)) { parentIsDiscord = 1; break; }
    if (!parentIsDiscord) return list[i].th32ProcessID;
  }
  return 0;
}

static int fail(const char *what, HRESULT hr) { fprintf(stderr, "ERRO %s 0x%08lx\n", what, (unsigned long)hr); fflush(stderr); return 2; }

int main(int argc, char **argv) {
  _setmode(_fileno(stdout), _O_BINARY);
  // SHIIN_AUDIO_EXCLUDE_PID: só para teste (exclui outro processo no lugar do Discord).
  char forced[32] = "";
  int isTest = GetEnvironmentVariableA("SHIIN_AUDIO_EXCLUDE_PID", forced, sizeof forced) > 0;
  DWORD target = isTest ? (DWORD)strtoul(forced, NULL, 10) : discordRoot();
  const char *who = isTest ? "teste" : "discord";
  if (!target) { target = argc > 1 ? (DWORD)strtoul(argv[1], NULL, 10) : GetCurrentProcessId(); who = "shiin"; }

  HRESULT hr = CoInitializeEx(NULL, COINIT_MULTITHREADED);
  if (FAILED(hr)) return fail("com", hr);

  HMODULE lib = LoadLibraryW(L"Mmdevapi.dll");
  ActivateFn activate = lib ? (ActivateFn)(void *)GetProcAddress(lib, "ActivateAudioInterfaceAsync") : NULL;
  if (!activate) return fail("sem-suporte", E_NOTIMPL);

  ActivationParams params = { 1 /* PROCESS_LOOPBACK */, { target, 1 /* EXCLUIR a árvore do processo */ } };
  PROPVARIANT pv; ZeroMemory(&pv, sizeof pv);
  pv.vt = VT_BLOB; pv.blob.cbSize = sizeof params; pv.blob.pBlobData = (BYTE *)&params;

  Handler handler = { { &handlerVtbl }, 1, CreateEventW(NULL, FALSE, FALSE, NULL) };
  IActivateAudioInterfaceAsyncOperation *op = NULL;
  hr = activate(L"VAD\\Process_Loopback", &IID_AudioClient, &pv, &handler.iface, &op);
  if (FAILED(hr)) return fail("ativar", hr);
  if (WaitForSingleObject(handler.done, 10000) != WAIT_OBJECT_0) return fail("ativar-tempo", E_FAIL);

  HRESULT result = E_FAIL; IUnknown *unk = NULL;
  hr = IActivateAudioInterfaceAsyncOperation_GetActivateResult(op, &result, &unk);
  if (FAILED(hr) || FAILED(result) || !unk) return fail("resultado", FAILED(hr) ? hr : result);
  IAudioClient *client = NULL;
  hr = IUnknown_QueryInterface(unk, &IID_AudioClient, (void **)&client);
  if (FAILED(hr)) return fail("cliente", hr);

  WAVEFORMATEX fmt = { WAVE_FORMAT_PCM, 2, 48000, 48000 * 4, 4, 16, 0 };
  hr = IAudioClient_Initialize(client, AUDCLNT_SHAREMODE_SHARED,
                               AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                               200000 /* 20 ms */, 0, &fmt, NULL);
  if (FAILED(hr)) return fail("iniciar", hr);
  HANDLE ready = CreateEventW(NULL, FALSE, FALSE, NULL);
  hr = IAudioClient_SetEventHandle(client, ready);
  if (FAILED(hr)) return fail("evento", hr);
  IAudioCaptureClient *capture = NULL;
  hr = IAudioClient_GetService(client, &IID_CaptureClient, (void **)&capture);
  if (FAILED(hr)) return fail("captura", hr);
  hr = IAudioClient_Start(client);
  if (FAILED(hr)) return fail("start", hr);

  fprintf(stderr, "OK %s=%lu\n", who, (unsigned long)target); fflush(stderr);

  static BYTE silence[48000 * 4];
  for (;;) {
    if (WaitForSingleObject(ready, 2000) != WAIT_OBJECT_0) continue;
    UINT32 frames = 0;
    while (SUCCEEDED(IAudioCaptureClient_GetNextPacketSize(capture, &frames)) && frames) {
      BYTE *data = NULL; DWORD flags = 0;
      if (FAILED(IAudioCaptureClient_GetBuffer(capture, &data, &frames, &flags, NULL, NULL))) return fail("ler", E_FAIL);
      size_t bytes = (size_t)frames * 4;
      const BYTE *out = (flags & AUDCLNT_BUFFERFLAGS_SILENT) || !data ? silence : data;
      if (bytes > sizeof silence) bytes = sizeof silence;
      if (fwrite(out, 1, bytes, stdout) != bytes) return 0; // o Shiin fechou: fim
      IAudioCaptureClient_ReleaseBuffer(capture, frames);
    }
    fflush(stdout);
  }
}
