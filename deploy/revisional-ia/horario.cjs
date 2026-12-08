'use strict';
// Expediente dos vendedores (horário de Brasília) para o modo "só triagem" do revisional:
//   seg a sex 08h–18h · sábado 08h–12h · domingo fechado.
// No expediente: a Júlia só faz a pergunta de triagem e a roleta distribui.
// Fora dele: a Júlia atende sozinha (análise, proposta) e o lead fica em Aguardando.
function partesBR(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { dia, min: Number(p.hour) * 60 + Number(p.minute) };
}
function expediente(d = new Date()) {
  if (process.env.REVISIONAL_EXPEDIENTE === '1') return true;   // simulador
  if (process.env.REVISIONAL_EXPEDIENTE === '0') return false;
  const { dia, min } = partesBR(d);
  if (dia >= 1 && dia <= 5) return min >= 8 * 60 && min < 18 * 60;
  if (dia === 6) return min >= 8 * 60 && min < 12 * 60;
  return false;
}
module.exports = { expediente, partesBR };
