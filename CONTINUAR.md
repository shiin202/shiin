# Shiin — guia para continuar o projeto

Cole este arquivo inteiro no começo da conversa com a outra IA.

## O que é
Shiin = programa Windows (Electron) com **otimizador do PC** + **acesso remoto estilo AnyDesk** (ID de 9 dígitos, WebRTC via PeerJS cloud grátis), **contas com Firebase** (login, código de acesso por pessoa, painel do dono) e **app Android** (WebView) que controla o PC.
Dono: GitHub `shiin202`, repositório `shiin202/shiin` (público). Conta Firebase de dono: nick `shiinplay` (campo `role: "admin"` no Firestore).

## Estrutura
- `src/main.js` — processo principal: admin, PowerShell, bandeja, instância única, acesso sem supervisão (senha com scrypt em `%APPDATA%\Shiin\config.json`, bloqueio após 5 erros), tarefa agendada "Shiin" (inicia com Windows, `--minimizado`), atualizador automático.
- `src/tweaks.js` — 30 otimizações (PowerShell) com `apply`/`undo`.
- `src/input.ps1` — injeta mouse/teclado (SendInput, Unicode, mouse relativo `R`).
- `src/remote.js` — acesso remoto (host e visualizador), arquivos, qualidade, otimizações remotas.
- `src/auth.js` + `auth.css` — login/cadastro/código/bloqueio (Firebase compat). Mesmo arquivo copiado no app Android.
- `src/dono.js` — Painel do Dono (gerar código, listar contas, bloquear).
- `src/firebase-config.js` — config pública do projeto Firebase `shiin-remote`.
- `src/vendor/` — peerjs e firebase compat (sem CDN).
- `installer.nsi` — instalador NSIS (escolher pasta, atalhos, firewall, tarefa agendada, desinstalador). `.onInit` fecha o Shiin e espera liberar arquivos.
- `android/` — app Android (Gradle, WebView + WebViewAssetLoader em `https://appassets.androidplatform.net/assets/www/index.html`). Interface em `android/app/src/main/assets/www/` (`app.js`, `app.css`, `index.html`).
- `.github/workflows/android.yml` — compila o APK a cada push em `android/**` e publica na branch `android` (`Shiin.apk` + `version.json`).
- `publicar-atualizacao.sh` — publica o instalador do PC na branch `updates` (`Shiin-Instalador.exe` + `latest.json`).

## Firebase (projeto `shiin-remote`, plano grátis Spark)
- Auth: e-mail/senha.
- Firestore (São Paulo): `codes/{SHIIN-XXXX-XXXX}` {usedBy, usedEmail, usedAt, note, createdAt}; `users/{uid}` {nick, email, code, blocked, createdAt, role?}.
- Regras: só admin cria/lê/apaga códigos; usuário só resgata código livre para si (batch: update code + create user com `getAfter`); só admin bloqueia/libera; usuário só muda o próprio `nick`.

## Atualização automática
- PC: o app lê `https://raw.githubusercontent.com/shiin202/shiin/updates/latest.json`, baixa, confere sha256 e instala com `/S`. Versões muito antigas (primeira 1.1.0) leem as **Releases** do GitHub (existe release v1.1.3).
- Android: o app lê `refs/heads/android/version.json` e mostra botão de baixar.

## Como gerar o instalador (Windows)
1. Instalar Node.js LTS e NSIS (nsis.sourceforge.io).
2. Na pasta do projeto: `npm install`
3. Aumentar `version` em `package.json`.
4. `npx electron-builder --win dir --x64`
5. `makensis /DVERSION=1.2.1 installer.nsi` → `dist\Shiin-Instalador-1.2.1.exe`
6. Publicar: copiar o .exe como `Shiin-Instalador.exe` + `latest.json` ({"version","notes","file":"Shiin-Instalador.exe","sha256","size"}) na branch `updates` (veja `publicar-atualizacao.sh`; roda no Git Bash).

## Situação em 05/12/2026
- Versão PC estável publicada para todos: **1.1.3**. A **1.2.0** (contas + painel + acesso sem supervisão + controle pelo celular) está pronta e foi instalada só no PC do dono para teste. **Falta publicar a 1.2.0 na branch `updates`** depois que o dono confirmar que o painel abriu.
- App Android **1.0.1**: corrigido o erro "Página da Web não disponível" (caminho dos assets). Falta o dono testar login + conexão ao PC.

## Pendências
1. Publicar PC 1.2.0 como atualização.
2. APK assina com chave de teste (muda a cada build → precisa desinstalar antes de atualizar). Solução: criar keystore e salvar nos secrets do repositório `SHIIN_KEYSTORE` (base64 do .jks, alias `shiin`) e `SHIIN_KS_PASS` — o workflow já usa se existir.
3. Em algumas redes 4G a conexão direta falha → adicionar servidor TURN grátis (ex.: Metered Open Relay) no `ICE` de `src/remote.js` e `android/.../www/app.js`.
4. Testar de verdade: digitação remota, arquivos, otimizações pelo celular, acesso sem supervisão.

## Preferências do dono
- Fala português, prefere respostas curtas e diretas.
- Não quer pagar nada: só serviços grátis.
- Visual futurista/neon animado.
