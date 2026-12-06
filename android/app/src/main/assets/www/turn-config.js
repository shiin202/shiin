// Pontes (TURN) grátis para quando a conexão direta falha entre redes diferentes.
// O programa busca primeiro a lista online (branch updates/turn.json) e usa esta como reserva.
window.SHIIN_TURN_URLS = [];   // endereços que devolvem credenciais (ex.: Metered)
window.SHIIN_TURN_STATIC = []; // servidores com usuário/senha fixos (ex.: ExpressTURN)
