'use strict';
const normal=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/_/g,' ').replace(/\s+/g,' ').trim();
function local(em,fuso){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:fuso,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(em)).filter(p=>p.type!=='literal').map(p=>[p.type,+p.value]));return {ano:p.year,mes:p.month,dia:p.day,hora:p.hour,minuto:p.minute};}
function utc(p,fuso){let v=Date.UTC(p.ano,p.mes-1,p.dia,p.hora,p.minuto);for(let i=0;i<3;i++){const l=local(v,fuso);v+=Date.UTC(p.ano,p.mes-1,p.dia,p.hora,p.minuto)-Date.UTC(l.ano,l.mes-1,l.dia,l.hora,l.minuto);}const l=local(v,fuso);return ['ano','mes','dia','hora','minuto'].every(k=>l[k]===p[k])?v:null;}
const numeros={um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12,quinze:15,vinte:20,trinta:30,quarenta:40,cinquenta:50,sessenta:60};
const n=v=>/^\d+$/.test(v)?+v:numeros[v];
// 26/12/2026: só vale pedido claro de contato em outro horário ("me chama amanhã às 10h"). Antes, "boa tarde",
// "vou te mandar a localização" ou "vocês podem vir ligar hoje?" viravam pedido, e a pergunta se repetia sem fim.
const DIA='(?:hoje|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado|dia \\d{1,2})';
const ACAO='(?:cham[ae]r?|lig(?:a|ue|ar)|retorn[ae]r?|procur[ae]r?|mand[ae]r? (?:uma )?(?:mensagem|msg))';
const PEDIDO=[new RegExp('\\bme '+ACAO+'\\b'),new RegExp('\\b'+ACAO+'(?:-me| (?:pra|para|a) (?:mim|eu))\\b'),
 new RegExp('\\b(?:cham[ae]r?|lig(?:a|ue|ar)|retorn[ae]r?|fal[ae]r?|convers[ae]r?|continu[ae]r?) (?:comigo )?(?:mais tarde|depois|outra hora|outro dia|'+DIA+')\\b'),
 new RegExp('\\bpode(?:m|ria)? '+ACAO+' (?:as|la pelas|pelas|depois das) \\d{1,2}'),
 new RegExp('\\bvolt[ae]r? a (?:me )?(?:falar|conversar|chamar|ligar)\\b')];
const VISITA=/\b(?:vir|vem|vim|venha|venham|instal\w*|tecnico|tecnicos)\b/; // é sobre a instalação, não sobre retorno
const CLIENTE_VOLTA=/\beu (?:te|lhe|vos)? ?(?:aviso|falo|chamo|retorno|ligo|procuro|volto|mando|entro)\b/;
const QUANDO=new RegExp('\\b(?:depois|mais tarde|(?:a|de|da|pela) (?:manha|tarde|noite)|outra hora|outro dia|daqui|'+DIA+'|(?:em|as?|das|pelas) \\d{1,2})\\b|\\d[:h]\\d|\\d{1,2}h\\b|\\d horas?\\b');
const PERIODOS={manha:[9,11],tarde:[14,16],noite:[19,20]};
const limpar=v=>normal(String(v||'').replace(/\[(?:audio|imagem|image|video|documento|arquivo|figurinha|sticker)[^\]]*\]/gi,' ').replace(/📝/g,' ')).replace(/\b(?:bom dia|boa tarde|boa noite)\b[\s,.!]*/g,'').trim();
/** "ok", "sim", "combinado": confirma o horário já marcado. */
const confirmacao=v=>/^(?:(?:sim|ok|okay|ta|bom|bem|certo|beleza|blz|combinado|pode|ser|isso|perfeito|obrigad[oa]|valeu|fechado|joia|show|otimo)\s*)+$/.test(limpar(v).replace(/[^a-z\s]/g,' ').replace(/\s+/g,' ').trim());
function interpretar(texto,{agora=Date.now(),fuso='America/Sao_Paulo',aguardandoHorario=false,agendadoPara=null}={}){
 const t=limpar(texto),pendente=aguardandoHorario||!!agendadoPara;if(!t)return null;
 if(/\b(?:nao (?:precisa (?:mais )?)?(?:me )?(?:chame|chama|chamar|liga|ligue|ligar|retorne|retornar)|cancel[ae]r? o (?:retorno|agendamento|horario))\b/.test(t))return pendente?{cancelar:true}:null;
 // Áudio longo que só cita um horário no meio não é pedido de retorno: a IA lê e responde.
 const contato=t.length<=200&&PEDIDO.some(r=>r.test(t))&&QUANDO.test(t)&&!VISITA.test(t)&&!CLIENTE_VOLTA.test(t);
 if(!contato){
  if(!pendente||t.length>80||t.includes('?')||VISITA.test(t))return null;
  // Respondendo à pergunta do horário, ou trocando a hora já marcada ("melhor às 15h").
  if(aguardandoHorario?!(QUANDO.test(t)||/^\d{1,2}(?::?\d{2})?$/.test(t)||/^(?:manha|tarde|noite)$/.test(t)):!/^(?:(?:pode ser|melhor|entao|mas|hoje|amanha|la|umas) ?)*(?:(?:as|pelas) \d{1,2}(?:[:h]\d{2}|h)?|\d{1,2}(?::\d{2}|h(?:\d{2})?| ?horas?))(?: da (?:manha|tarde|noite))?[.! ]*$/.test(t))return null;
 }
 let depois=t.match(/\b(?:daqui(?: a)?|em)\s+(\d+|um|uma|dois|duas|tres|quatro|cinco|dez|quinze|vinte|trinta|quarenta|sessenta)\s*(minutos?|mins?|min|horas?|h|dias?)(?:\s*(?:e\s*)?(meia|\d+)\s*(?:minutos?|min)?)?/);
 if(depois){const valor=n(depois[1]),un=depois[2],extra=depois[3]==='meia'?30:+depois[3]||0,m=un.startsWith('d')?valor*1440:un.startsWith('h')?valor*60+extra:valor;if(m<=0||m>525600)return {esclarecer:true};return {em:new Date(agora+m*60000).toISOString(),fuso};}
 let h=t.match(/\b(?:as?|das|pelas?|umas|horario(?: das?)?)\s+(\d{1,2}|uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)(?:(?:[:h.])(\d{1,2}))?(?:\s*(?:horas?|h))?(?:\s+e\s+(meia|quinze))?/)||t.match(/\b(\d{1,2})[:h](\d{1,2})?\b/)||t.match(/\b(\d{1,2})\s*horas?\b/)||(aguardandoHorario?(t.match(/^(\d{1,2})(\d{2})$/)||t.match(/^(\d{1,2})$/)):null);
 let periodo=(t.match(/\b(manha|tarde|noite)\b/)||[])[1];if(/\bmais tarde\b/.test(t))periodo=undefined;
 const temDia=new RegExp('\\b'+DIA+'\\b').test(t.replace(/\bhoje\b/g,''));
 if(!h&&!periodo&&!(aguardandoHorario&&temDia))return {esclarecer:true};
 let hora=h?n(h[1]):periodo?PERIODOS[periodo][0]:10,minuto=+(h?.[2]||0);const semHora=!h;h=h||[''];
 if(!semHora&&hora>=1&&hora<=6&&!/^0/.test(h[1])&&!/\b(?:manha|madrugada)\b/.test(t))hora+=12;if(h[3])minuto=h[3]==='meia'?30:15;
 if(!semHora&&/\b(?:tarde|noite)\b/.test(t)&&!/\bmais tarde\b/.test(t)&&hora<12)hora+=12;if(hora>23||minuto>59)return {esclarecer:true};
 const l=local(agora,fuso),base=new Date(Date.UTC(l.ano,l.mes-1,l.dia)),data=t.replace(h[0],'').match(/\b(?:dia\s*)?(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?\b/);
 if(data){let ano=data[3]?+data[3]:l.ano;if(ano<100)ano+=2000;base.setUTCFullYear(ano,+data[2]-1,+data[1]);if(base.getUTCDate()!==+data[1]||base.getUTCMonth()!==+data[2]-1)return {esclarecer:true};}
 else if(/depois de amanha/.test(t))base.setUTCDate(base.getUTCDate()+2);
 else if(/amanha/.test(t))base.setUTCDate(base.getUTCDate()+1);
 else {const dias=['domingo','segunda','terca','quarta','quinta','sexta','sabado'],dia=dias.findIndex(d=>new RegExp('\\b'+d+'(?:-feira)?\\b').test(t));if(dia>=0){let salto=(dia-base.getUTCDay()+7)%7;if(!salto)salto=7;base.setUTCDate(base.getUTCDate()+salto);}}
 // "melhor às 15h" depois de marcar para amanhã continua sendo amanhã; "dia 28" sem mês é o próximo dia 28.
 const diaSo=!data&&t.match(/\bdia (\d{1,2})\b/);
 if(diaSo){const d=+diaSo[1];if(d<1||d>31)return {esclarecer:true};if(d<l.dia)base.setUTCMonth(base.getUTCMonth()+1,1);base.setUTCDate(d);if(base.getUTCDate()!==d)return {esclarecer:true};}
 else if(agendadoPara&&!data&&!temDia&&!/\bhoje\b/.test(t)&&Date.parse(agendadoPara)>agora){const m=local(Date.parse(agendadoPara),fuso);base.setUTCFullYear(m.ano,m.mes-1,m.dia);}
 const montar=()=>utc({ano:base.getUTCFullYear(),mes:base.getUTCMonth()+1,dia:base.getUTCDate(),hora,minuto},fuso);
 let em=montar();
 if(semHora&&periodo&&em!==null&&em<=agora){hora=PERIODOS[periodo][1];em=montar();}
 if(em!==null&&em<=agora&&!semHora&&!data&&!diaSo&&!/hoje|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado/.test(t)){base.setUTCDate(base.getUTCDate()+1);em=utc({ano:base.getUTCFullYear(),mes:base.getUTCMonth()+1,dia:base.getUTCDate(),hora,minuto},fuso);}
 if(em===null||em<=agora||em-agora>366*86400000)return {esclarecer:true};return {em:new Date(em).toISOString(),fuso};
}
function configurar(d={}){const c=d.lembretes_inteligentes||{};const ativo=c.ativo!==undefined?c.ativo===true:d.reengajamento_inteligente_ativo===true;const minutos=c.minutos||d.reengajamento_lembretes?.map(m=>m.minutos)||[];const valido=Array.isArray(minutos)&&[4,5,6].includes(minutos.length)&&minutos.every((n,i)=>Number.isFinite(Number(n))&&Number(n)>0&&(!i||Number(n)>Number(minutos[i-1])));const fuso=c.fuso||'America/Sao_Paulo';try{local(Date.now(),fuso);}catch{return {ativo:false,erro:'Fuso inválido'};}return {ativo:ativo&&valido,minutos:Array.isArray(minutos)?minutos.map(Number):[],fuso,limite:valido?minutos.length:5,erro:ativo&&!valido?'Configure quatro, cinco ou seis horários crescentes':null};}
module.exports={interpretar,confirmacao,configurar,local,utc};
