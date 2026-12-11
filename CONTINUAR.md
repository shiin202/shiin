# Shiin — guia para continuar o projeto (ChatGPT ou Claude)

Dono: Shiin (GitHub `shiin202`, Firebase nick `shiinplay`). Fala português, quer respostas curtas e diretas.
**Regra de ouro: só serviços grátis.** Nada que peça cartão (Cloudflare TURN e Metered 20 GB pediram cartão → descartados).

## Estado atual (06/12/2026)
- **PC: 1.4.10** (Electron 33) — Central de Segurança e atualização distribuída pela branch `updates`.
- **Celular: 1.4.3** (Android WebView) — APK distribuído pela branch `android` via GitHub Actions com a versão no nome do arquivo.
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
- `.github/workflows/android.yml` — gera e assina o APK (secrets `SHIIN_KEYSTORE`/`SHIIN_KS_PASS`), `versionCode = GITHUB_RUN_NUMBER + 100`. Publica `Shiin-X.Y.Z.apk` e atualiza o manifesto. O alias `Shiin.apk` continua servindo aos aplicativos que usam o endereço antigo.

## Como publicar uma versão do PC (Linux)
```
npm install
npx electron-builder --win dir
node build-manifest.js
makensis -DVERSION=X.Y.Z installer.nsi
```
Suba `"version"` no `package.json` antes de compilar. Na branch `updates`, publique o executável e o `latest.json` juntos em um commit acrescentado ao histórico atual. O `publicar-atualizacao.sh` antigo recria a branch e pode remover a pasta `manager/`. No Android, subir `versionName` em `android/app/build.gradle` e dar push em `main` dispara a publicação pelo Actions.

## Cuidados
- Nunca compartilhar `D:\shiinboost\chave-do-app-NAO-COMPARTILHE` (chave de assinatura do APK).
- Senhas/chaves de TURN ficam no Firestore (`config/turn`), **não** no GitHub (repo público).
- Mexendo no PC dele: não mexer nas telas da live nem minimizar o jogo.

## Windows 1.4.2 e Android 1.3.5

- A área Conversas abre chat de amigos, chamadas, salas, comunidade, ajuda, chamados e perfil. `social-data.js`, `social.js`, `social-media.js`, `social-config.js` e `social.css` têm cópias idênticas nos dois aplicativos. Ao alterar, copie para `android/app/src/main/assets/www/`.
- As conversas têm recibos, indicador de digitação, anexos de até 128 KB e histórico paginado. A lista de conversas recentes combina duas consultas de até 50 documentos e o contador fica no aparelho.
- Ajuda integrada funciona com ou sem Gemini. `support-worker/` contém o intermediário opcional que confere a sessão da conta, limita requisições e envia apenas a pergunta confirmada. Mantenha `GEMINI_API_KEY` como segredo do Worker. O Firestore guarda chamados, categorias e respostas do dono.
- Reunião de até seis pessoas e Cinema usam PeerJS e os servidores retornados por `loadIce()`. Windows pode transmitir a tela no modo Reunião ou Cinema, com opção de áudio do sistema no Cinema. Android pode assistir na horizontal, usar microfone e câmera. A qualidade varia conforme conexão, número de pessoas e uso de TURN.
- A pausa do Cinema suspende o áudio e troca o vídeo transmitido durante a pausa. O anfitrião controla manualmente o reprodutor de origem. O código da sala funciona como convite privado, com validade máxima de quatro horas. Compartilhe só com participantes convidados.
- Comunidade tem cinco canais, avisos exclusivos do dono, respostas, reações, exclusão e silenciamento de uma hora. Perfis têm apelido, bio, status manual e avatar de catálogo. Android tem notificações locais enquanto o sistema mantém o aplicativo ativo em segundo plano. O Windows oferece pedido de ajuda com aceite e relatório de CPU, RAM e espaço livre com confirmação.
- A sessão remota fecha depois de mais de oito segundos sem mensagens. No Android, cinco segundos em segundo plano aciona a saída, com exceção do seletor de arquivos. Reconexão automática exige token e ID do par. O instalador preserva backups numerados, prepara a cópia antes de trocar pastas e grava `%TEMP%\shiin-install.log`.
- As regras sociais do `firestore.rules` foram publicadas no Console do Firebase em 06/12/2026. A versão ativa foi conferida com o arquivo testado. `firebase.local.json` e `tests/` reproduzem os testes locais. Ainda falta verificar a atualização completa em Windows já instalado e testar chamadas e Cinema entre aparelhos reais.

## Cinema com Discord

- A área Cinema tem entrada própria no Windows e Android. O dono anuncia um título e um horário por sala. Os avatares caminham até as poltronas, que podem ser trocadas desde que livres. Cada aparelho escolhe visão da sala, preencher tela ou tela cheia.
- `cinema-worker/` contém o login Discord e a verificação dos canais de voz Sala 1 e Sala 2 no servidor FAMIiLIA SHIINPLAY. O Cinema muda para a sala da chamada e cada sala tem transmissão e chat independentes. As regras de produção exigem confirmação recente emitida pelo verificador para a sala exata. Para configurar outra instalação, siga `cinema-worker/README.md`.
- Mantenha `cinema.js`, `cinema.css` e os arquivos sociais sincronizados entre `src` e `android/app/src/main/assets/www`. O modo Cinema recebe vídeo em ambos, com transmissão pelo Windows.
- Apenas a conta do dono pode publicar a programação e controlar a exibição. No Windows pode escolher um vídeo local ou capturar tela/janela ao vivo. Os espectadores assistem no Shiin e o vídeo não é armazenado no Firestore.
- O botão Entrar com Discord abre o aplicativo instalado e usa um código temporário com o comando `/shiin-cinema`, registrado no servidor do dono. Os botões das duas salas também abrem o aplicativo Discord. O Windows guarda neste PC a fonte escolhida por sala. A chamada e o clique para iniciar a exibição são necessários para transmitir.
- A entrada mostra o estado do vínculo antes da programação. A prévia das poltronas fica recolhida até ser aberta e, dentro da sala, os controles de transmissão aparecem acima da tela do Cinema. O seletor de tela permite cancelar e tentar de novo.
- Validação pendente entre aparelhos reais: atualização do Windows a partir da versão anterior, instalação sobre a versão anterior no Android, entrada e troca entre as chamadas, escolha de assentos e reprodução com áudio do Windows para o Android.

## Central de Segurança do Windows 1.4.10 em teste local

- A aba Segurança abre a Central. O painel consulta antivírus registrado, Microsoft Defender, eventos do antivírus, firewall, exclusões e algumas configurações do Windows. Os pontos são a soma de verificações conhecidas. Não há cobertura de CVEs nem garantia de ausência de malware.
- `src/security/` contém o inventário e as ações do Windows, o analisador de arquivos, o cofre e o monitor de atividade. As rotas são exclusivas da janela principal do Windows. O instalador continua a pedir administrador. A interface usa as permissões atuais e as operações administrativas pedem elevação quando necessário. O atalho para reabrir como administrador continua disponível ao tentar uma otimização que exige elevação.
- Quando o Shiin roda sem privilégios, uma atualização pode ser baixada automaticamente. Para instalar, clique em Atualizar agora e aceite o pedido do Windows. A interface só fecha se o instalador for aberto. O executável de atualização é revalidado antes do uso.
- ZIP e APK têm leitura de índice e amostra limitada de scripts sem extração. RAR e 7Z têm leitura de nomes pelo `tar.exe` do Windows quando reconhecidos. Arquivos comprimidos aninhados ou com senha não têm o conteúdo aberto. Nenhum arquivo é executado pelo analisador.
- O cofre isola arquivos selecionados de Downloads, com AES-GCM e metadados protegidos pelo Windows. A quarentena do Defender é gerenciada na Segurança do Windows. Desativação com backup atende tarefas fora da pasta Microsoft e entradas pessoais Run/RunOnce. DNS, hosts, proxy, certificados, serviços, drivers e WMI ficam disponíveis para auditoria.
- Consultas de reputação exigem chave própria e confirmação. Não existem uploads. O monitor de atividade é opcional e guarda só contagens na sessão. Exportações HTML, PDF, TXT e JSON são locais.

## Revisão do Claude (06/12, PC 1.4.6 / Android 1.3.9)
- Revisado: segredos (nada vazado), regras do Firestore (ok), XSS no chat/painéis (ok, tudo escapado), acesso remoto ponta a ponta (ok).
- Android: sair do app por alguns segundos agora **estaciona** a sessão (`shiinCloseForBackground()` sem `bye`); ao voltar (`onResume` → `shiinForeground()`) reconecta com o `tok` sem pedir Aceitar. Fechar o app de vez (`onDestroy` → `shiinCloseForBackground(true)`) encerra e libera o PC.
- PC: se o **mesmo aparelho** (mesmo `conn.peer`) conectar de novo, a sessão/pedido velho é trocado pelo novo em vez de responder `busy`.
- Testes `social-ui` e `social-rules` precisam de `jsdom` e `@firebase/rules-unit-testing` (+ emulador) instalados para rodar.
- PC 1.4.7 / Android 1.4.0: o último movimento do mouse/dedo sempre é enviado (antes era descartado pelo limitador e o cursor parava antes do lugar).
- PC 1.4.8 / Android 1.4.1 (Cinema): áudio Opus estéreo 192 kbps (sdpTransform `hiFiAudio`), vídeo até 8 Mbps dividido pelo nº de pessoas (24 Mbps total, mín. 3), `maintain-framerate`, contentHint motion/music, jitterBufferTarget 250 ms em quem assiste.
- PC 1.4.9 / Android 1.4.2 (remoto): `preferH264` (sdpTransform) na oferta de quem acessa e na resposta do host → vídeo em H.264 (codificação pela placa de vídeo no Windows, decodificação por hardware no celular). Testado: inbound codec H264 42e01f.

## Bot PULSE dentro do Shiin (PC 1.4.12)
- Aba **Bot PULSE** (só aparece se existir `Documentos\boot discord\src\index.js`; outra pasta: `pulse.dir` em `%APPDATA%\Shiin\config.json`). Nos PCs dos clientes ela fica escondida e nada roda.
- `src/pulse.js` (processo principal) abre `src/pulse-runner.js` com o Node do PC, sem janela: um para `node src/index.js` e outro para `node publicar.mjs --watch`. O executor reinicia o processo se cair (espera 2 s, dobrando até 60 s) e grava `data\bot.log` / `data\publicar.log` (troca para `.1` acima de 2 MB), apagando o token do `.env` e qualquer texto com formato de token do Discord.
- Opções: iniciar junto com o Shiin (padrão ligado) e manter rodando ao fechar (padrão desligado). Os PIDs ficam em `%APPDATA%\Shiin\pulse-pids.json`; ao abrir de novo, o Shiin adota os processos que continuaram rodando em vez de abrir duplicados.
- Teste: `node tests/pulse.test.js`.
