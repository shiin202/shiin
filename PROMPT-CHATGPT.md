Você vai continuar o desenvolvimento do **Shiin**, meu programa para Windows (Electron) + app Android, que já tem otimizador de PC, acesso remoto estilo AnyDesk, contas Firebase com código de acesso, amigos e Painel do Dono.

## Antes de começar
1. Use o código do GitHub **shiin202/shiin**, branch **main** (é a versão mais nova).
2. Leia o arquivo **CONTINUAR.md** na raiz: lá está como tudo funciona, como publicar as atualizações do PC (branch `updates`) e do celular (GitHub Actions → branch `android`), e os cuidados.
3. Versões atuais: **PC 1.4.0**, **Android 1.3.3**. Suba a versão a cada entrega.

## Regras que não podem ser quebradas
- **Só serviços grátis.** Nada que peça cartão de crédito. Firebase continua no plano Spark (grátis).
- **Nenhuma senha/chave no GitHub** (o repositório é público). Chaves ficam no Firestore em `config/...`, legíveis só por contas ativas (`isActive()`), editáveis só pelo dono (`isAdmin()`).
- **Não quebrar o que já funciona:** acesso remoto (vídeo pedido por quem acessa, "ligar de volta" via `rings`, reconexão automática com `tok`, pontes TURN de `config/turn`), login com código, amigos, Painel do Dono, auto-update.
- **Atualização do celular continua pelo navegador** (baixar e instalar por cima). Não usar `REQUEST_INSTALL_PACKAGES` (dá alerta do Play Protect).
- Toda função nova tem que existir **no PC e no celular**, com o mesmo visual futurista/animado do programa.
- Toda coleção nova no Firestore precisa de **regra em `firestore.rules`** (só participantes leem/escrevem; dono modera). Me avise para eu publicar as regras no console.
- Economizar o Firebase grátis (50 mil leituras / 20 mil escritas por dia): `limit()` nas listas, paginação, nada de ler coleção inteira.
- Voz, vídeo, tela e cinema vão **direto entre os aparelhos** (WebRTC via PeerJS que já usamos), não pelo Firebase.
- Nunca mexer na pasta `chave-do-app-NAO-COMPARTILHE`.

## 0. CORRIGIR PRIMEIRO: sessão "fantasma" quando o app do celular é fechado
**O que acontece:** conectei no PC pelo celular, fechei o app do celular, e o PC **continuou achando que estava conectado**. Quando tentei acessar de novo, não deixou (o PC respondeu "já está em outra sessão" / `busy`).

**Por quê:** ao fechar o app, o celular não manda `bye`, e a conexão WebRTC só "morre" depois de muito tempo. O host continua com `host` preenchido e recusa novas conexões. A nova conexão também não tem o `tok` da reconexão (o app foi fechado), então não entra como "resume".

**Como corrigir (PC `src/remote.js` e Android `app.js`/`MainActivity.java`):**
1. **Host verifica se quem acessa ainda está vivo:** guardar `host.lastSeen = Date.now()` a cada mensagem recebida (o visualizador já manda `ping` a cada 2 s). Se passar **8 s sem nada**, encerrar a sessão (`endHost(..., true)`), liberar o PC e o overlay.
2. **Mesmo aparelho voltando:** se chegar `hello` de um `conn.peer` igual ao da sessão atual (mesmo ID do celular/PC), encerrar a sessão velha na hora e tratar a nova normalmente (sem responder `busy`). Se a sessão velha caiu há menos de 2 min, aceitar sem pedir "Aceitar" de novo.
3. **Celular avisa ao fechar:** no app, mandar `{t:'bye'}` em `pagehide`/`visibilitychange` (quando o app vai para segundo plano por mais de alguns segundos) e no `onDestroy`/`onPause` da `MainActivity` (chamar uma função JS pelo WebView que manda o `bye` e fecha a conexão).
4. **Botão "Desconectar" sempre visível** no PC enquanto alguém está conectado (já existe `#hostEnd`, garantir que aparece e funciona) e um botão "Encerrar sessões presas" no Painel do Dono/Remoto.
5. Testar: conectar pelo celular → matar o app → em até 10 s o PC volta a "pronto" → conectar de novo funciona.

## O que quero adicionar (nesta ordem)

### 1. Chat (PC e celular)
- Conversa 1-a-1 com amigos: texto, emojis, fotos/arquivos pequenos, "digitando…", "visto", horário, notificação de mensagem nova.
- Firestore: `chats/{idDoPar}/msgs` (idDoPar = uids ordenados `a_b`). Só os dois participantes leem/escrevem.
- Lista de conversas com a última mensagem e contador de não lidas.

### 2. Suporte: "Falar com o dono" + Assistente
- Botão **"Ajuda"** no PC e no celular. Primeiro responde um **assistente com IA** (API do **Gemini**, plano grátis do Google AI Studio). Ele usa um texto de ajuda do Shiin (como conectar, códigos, atualização, otimizador, problemas comuns).
- A chave do Gemini **não pode ir no app**: guarde em `config/ai` no Firestore (só contas ativas leem). Se o limite grátis acabar, mostrar "assistente indisponível, fale com o dono".
- Se o assistente não resolver, botão **"Chamar o Shiin"**: a conversa (com o histórico da dúvida) cai no meu **Painel do Dono** como ticket (`support/{id}`), com notificação no meu PC e celular. Eu respondo por ali e a pessoa recebe no chat dela.
- No Painel do Dono: lista de tickets (aberto/resolvido) e as dúvidas mais frequentes.

### 3. Chamadas (voz e vídeo)
- Ligar para um amigo pelo PC ou celular: **voz** e **vídeo** (câmera), com tela de "chamando…", aceitar/recusar, toque, mutar, desligar, trocar câmera no celular.
- Usar `peer.call` do PeerJS que já temos, com os mesmos servidores ICE/TURN (`loadIce()`).
- Durante o **acesso remoto**: botão de **microfone** na barra para conversar enquanto controla o PC.
- Aviso de chamada: Firestore `calls/{id}` (quem liga, tipo, horário), apagado quando atende/recusa/expira.
- No Android: pedir permissão de microfone/câmera (WebView `onPermissionRequest` + permissões no Manifest).

### 4. Reunião (grupo de 3 a 6 pessoas)
- Criar sala com código/link, entrar pelo PC ou celular.
- Voz, vídeo, **compartilhar tela**, chat da sala, mutar todos (quem criou), levantar a mão.
- Malha WebRTC (cada um conecta com todos). Limitar a 6 pessoas e baixar a qualidade automática quando tiver muita gente.
- Firestore só para a lista de quem está na sala: `rooms/{id}/members`.

### 5. Cinema (assistir junto)
- Sala de cinema com amigos: quem abre a sala **transmite um vídeo ou a tela** (filme, YouTube, jogo) com **áudio do sistema**, e os outros assistem **sincronizado**.
- No PC: capturar tela + áudio (`desktopCapturer` com `audio: 'loopback'` no Windows). Opção de escolher só uma janela.
- Controles: play/pausa para todos (só o dono da sala), volume individual, tela cheia, chat lateral e **reações** (emojis voando na tela), voz opcional.
- No celular: assistir em tela cheia na horizontal, com chat e reações.
- Qualidade alta (1080p, 30-60 fps) quando a conexão é direta; quando passar pela ponte TURN, limitar para economizar.

### 6. Comunidade
- Área **Comunidade** com canais: `#geral`, `#dúvidas`, `#otimização`, `#novidades` (só o dono posta), `#jogos`.
- Mensagens com nick, avatar, horário, responder, reações.
- **Avisos do dono:** quando eu postar em #novidades, aparece um aviso para todos no PC e no celular.
- **Moderação** no Painel do Dono: apagar mensagem, silenciar por tempo, bloquear conta (já existe bloqueio de conta).
- Firestore: `community/{canal}/msgs` com `limit(50)` e paginação.

### 7. Extras
- **Status** do amigo: online / jogando / ausente / em chamada.
- **Perfil**: foto/avatar, nick, bio curta.
- Botão **"Pedir ajuda"** que já abre o acesso remoto com o dono (eu) aceitando.
- **Diagnóstico com 1 clique**: a pessoa envia um relatório do PC (CPU, RAM, disco, temperatura, ping) direto no chat comigo.
- **Notificações no celular** (Firebase Cloud Messaging é grátis) para mensagem, chamada, pedido de acesso e aviso do dono. Se FCM precisar de servidor pago, usar notificação local enquanto o app estiver aberto/em segundo plano.

## Como entregar
- Faça **uma função de cada vez**, teste, e publique PC + celular juntos.
- Ao terminar cada etapa, me diga em poucas linhas: o que mudou, a versão nova, e se preciso publicar regras novas do Firestore (cole as regras completas).
- Atualize o **CONTINUAR.md** no final de cada etapa, para o Claude conseguir continuar depois.
- Respostas curtas e diretas, em português.
