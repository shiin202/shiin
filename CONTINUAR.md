# Shiin — guia para continuar o projeto (ChatGPT ou Claude)

Dono: Shiin (GitHub `shiin202`, Firebase nick `shiinplay`). Fala português, quer respostas curtas e diretas.
**Regra de ouro: só serviços grátis.** Nada que peça cartão (Cloudflare TURN e Metered 20 GB pediram cartão → descartados).

## Estado atual (06/12/2026)
- **PC: 1.4.0** (Electron 33) — publicado na branch `updates` (auto-update).
- **Celular: 1.3.3** (Android WebView) — publicado na branch `android` via GitHub Actions.
- Links para amigos (sempre a versão mais nova):
  - PC: https://github.com/shiin202/shiin/raw/updates/Shiin-Instalador.exe
  - Android: https://github.com/shiin202/shiin/raw/android/Shiin.apk

## Repositório `shiin202/shiin` (branch `main`)
- `src/main.js` — processo principal: bandeja, instância única, updater (baixa `latest.json` da branch `updates` e roda o instalador com `/S`), senha de acesso sem supervisão (scrypt, bloqueio 5 tentativas/5 min), IPC `remote:request` (traz a janela pra frente quando alguém pede acesso).
- `src/preload.js` — ponte `window.shiin` (input, screenSource, overlay, unattCheck, remoteRequest…).
- `src/remote.js` — **acesso remoto** (PeerJS cloud 0.peerjs.com + WebRTC). Pontos-chave:
  - ID de 9 dígitos, prefixo `shiin-v1-`.
  - Quem acessa pede o vídeo (`peer.call` com `metadata:{screen:true}` e stream falso 2x2) → passa por redes que bloqueiam um sentido.
  - **"Ligar de volta"**: se a conexão não abre em 6 s, o visualizador grava `rings/{hostId}_{meuId}` no Firestore; o host escuta `rings where to==myId` e conecta de volta com `metadata:{reverse:true}`.
  - **Reconexão automática**: host manda `tok` no `accepted`; se cair, o visualizador reconecta com `hello.resume=tok` por até 2 min e o host aceita sem perguntar. Watchdog: sem `pong` por 9 s = queda.
  - **Pontes TURN**: `loadIce()` lê `config/turn` (campo `json`) do Firestore — só contas ativas leem. Hoje tem a ExpressTURN grátis (1 TB/mês, servidor na França). Quando passa pela ponte, `checkRelay()` limita a 8 Mbps.
  - Modo compatível (JPEG por DataConnection separada `metadata:{frames:true}`) se nenhum quadro chegar em 7 s.
  - Baixa latência: `playoutDelayHint/jitterBufferTarget = 0`, até 25–40 Mbps, 60 fps, resolução nativa.
  - Entrada: `input.ps1` (SendInput) — M/R/D/U/W/K/T.
- `src/auth.js` — login/cadastro Firebase (e-mail/senha + código de acesso de uso único gerado pelo dono). `ShiinAuth.friends` (amigos).
- `src/dono.js`, `src/amigos.js` — Painel do Dono e Amigos (PC).
- `firestore.rules` — **regras publicadas no console**. Coleções: `codes`, `users` (+ `friends`), `profiles`, `friendReqs`, `rings`, `config`. Admin = `users/{uid}.role == 'admin'` (só a conta `shiinplay`).
- `installer.nsi` + `build-manifest.js` — instalador NSIS com `requireAdministrator` (resedit).
- `android/` — app Android: `app/src/main/assets/www/app.js` (mesma lógica do remoto: ligar de volta, reconexão, TURN), `MainActivity.java` (atualização abre o navegador — **não** usar instalação dentro do app, dá alerta do Play Protect).
- `.github/workflows/android.yml` — gera e assina o APK (secrets `SHIIN_KEYSTORE`/`SHIIN_KS_PASS`), `versionCode = GITHUB_RUN_NUMBER + 100`.

## Como publicar uma versão do PC (Linux)
```
npm install
npx electron-builder --win dir
node build-manifest.js
makensis -DVERSION=X.Y.Z installer.nsi
./publicar-atualizacao.sh X.Y.Z "o que mudou"
```
(subir `"version"` no `package.json` antes). Android: subir `versionName` em `android/app/build.gradle` e dar push em `main` — o Actions publica sozinho.

## Cuidados
- Nunca compartilhar `D:\shiinboost\chave-do-app-NAO-COMPARTILHE` (chave de assinatura do APK).
- Senhas/chaves de TURN ficam no Firestore (`config/turn`), **não** no GitHub (repo público).
- Mexendo no PC dele: não mexer nas telas da live nem minimizar o jogo.

## Próximo passo pedido: novas funções (PC e celular)
Ordem combinada:
1. **Chat com amigos + "Falar com o dono"** — Firestore `chats/{idPar}/msgs`; regras: só os dois participantes leem/escrevem. "Falar com o dono" abre chat com a conta admin e notifica no Painel do Dono.
2. **Chamada de voz** (também durante o acesso remoto) — `peer.call` com áudio do microfone; botão de microfone na barra do visualizador e no app.
3. **Reunião em grupo (3–5 pessoas)** — malha WebRTC (cada um liga para todos), voz + compartilhar tela.
4. **Assistente com IA** — API do Gemini (plano grátis do Google AI Studio) com texto de ajuda do Shiin; se não resolver, botão "chamar o Shiin" → cai no chat do dono. A chave da API **não pode ir no app**: guardar em `config/ai` no Firestore (lido só por contas ativas) ou usar uma função grátis.
5. **Comunidade** — canais (`#dúvidas`, `#otimização`, `#novidades`), avisos do dono, moderação no Painel do Dono.
6. Extras: notificações no celular (Firebase Cloud Messaging), status online/jogando, botão "Pedir ajuda" que já abre o acesso remoto, diagnóstico do PC com 1 clique.

Limites do Firebase grátis: 50 mil leituras e 20 mil escritas por dia — usar `onSnapshot` com `limit()` no chat. Voz/vídeo não gastam Firebase (vão direto entre os aparelhos).
