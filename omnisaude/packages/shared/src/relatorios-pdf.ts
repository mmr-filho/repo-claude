/**
 * A conta das colunas do PDF dos relatórios sem o pdf-lib, para o PDF da API
 * (apps/api/src/modules/relatorios/exportacao/pdf.ts) e o construtor da web dizerem o mesmo: a página (`PAGINA_PDF`), o
 * texto em WinAnsi (`textoWinAnsi`, a troca do `toWinAnsi` das assinaturas), a medida do texto na Helvetica e na
 * Helvetica-Bold (`medirTextoPdf`), as larguras mínimas de uma coluna (`minimasDaColunaPdf`) e a divisão da página
 * entre as colunas (`largurasDasColunasPdf`). `colunasNoPdf` (relatorios.ts) junta isso à especificação e ao layout.
 *
 * A medida é a do pdf-lib (`widthOfTextAtSize` das fontes padrão): a soma das larguras dos caracteres e dos ajustes de
 * cada par (kerning), em milésimos do tamanho, vezes tamanho / 1000, o mesmo número. As tabelas são as métricas AFM do
 * @pdf-lib/standard-fonts para os 218 caracteres da WinAnsi; o teste apps/api/test/relatorios-pdf-colunas.test.ts
 * confere a troca, a medida e as larguras com o pdf-lib.
 *
 * Só tipos de relatorios.ts: este arquivo não tem dependência em tempo de execução (relatorios.ts importa daqui).
 */
import type { FormatoValor, Granularidade, MascaraCampo } from './relatorios';

/**
 * A página do PDF (pontos): A4, a margem, o corpo das linhas e dos títulos das colunas (8 pt), o espaço de cada lado da
 * célula, as linhas do título de uma coluna (o que passa sai cortado com reticências), a largura mínima de uma coluna
 * de texto livre (o começo do texto, com as reticências, ainda aparece) e a folga na largura mínima do valor de formato
 * fixo (a medida é a da amostra, e o par de letras com ajuste varia um pouco).
 */
export const PAGINA_PDF = { a4: { menor: 595.28, maior: 841.89 }, margem: 36, corpo: 8, espacoCelula: 3, linhasTituloColuna: 2, pisoColuna: 20, folgaAmostra: 0.5 } as const;

/** Fonte do texto no PDF: a Helvetica das linhas ou a Helvetica-Bold dos títulos. */
export type FontePdf = 'regular' | 'negrito';

/** Largura, em pontos, do texto (já em WinAnsi) na fonte e no tamanho: `medirTextoPdf` ou, no PDF da API, a do pdf-lib. */
export type MedidaTextoPdf = (texto: string, fonte: FontePdf, tamanho: number) => number;

const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split(''));

/** Mantém só o que a codificação WinAnsi das fontes padrão do PDF representa (o resto vira "?"), como o `toWinAnsi` das assinaturas. */
export function textoWinAnsi(texto: string): string {
  return [...texto.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '  ')]
    .map((ch) => {
      const c = ch.codePointAt(0) ?? 0;
      if (ch === '\n' || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WINANSI_EXTRA.has(ch)) return ch;
      return '?';
    })
    .join('');
}

// Métricas da Helvetica e da Helvetica-Bold (@pdf-lib/standard-fonts): a largura de cada caractere da WinAnsi, na ordem
// de CARACTERES, e os pares com ajuste, por valor (cada dois caracteres da lista são um par), em milésimos do tamanho.
const CARACTERES =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~\u00a0¡¢£¤¥¦§¨©ª«¬\u00ad®¯°±²³´µ¶·¸¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿŒœŠšŸŽžƒˆ˜–—‘’‚“”„†‡•…‰‹›€™';
const LARGURAS_REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500,
  667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556,
  500, 722, 500, 500, 500, 334, 260, 334, 584, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667,
  667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278,
  278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500, 1000, 944, 667, 500, 500, 611, 500, 556, 333, 333, 556, 1000, 222, 222, 222, 333, 333, 333, 556, 556, 350, 1000, 1000, 333,
  333, 556, 1000,
];
const AJUSTES_REGULAR: Record<string, string> = {
  '15': 'rirkrlrurìrírîrïrùrúrûrü',
  '25': 'rmrnrñ',
  '30': 'r:r;rprvryrýrÿrŸ',
  '40': 'rt',
  '50': 'f’',
  '60': 'f”',
  '-180': 'P,P.',
  '-160': 'L’',
  '-150': 'F,F.',
  '-140': 'LYLÝL”T-T\u00adY,Y-Y.YaYeYoY\u00adYàYáYâYãYäYåYèYéYêYëYòYóYôYõYöYøÝ,Ý-Ý.ÝaÝeÝoÝ\u00adÝàÝáÝâÝäÝåÝèÝéÝêÝëÝòÝóÝôÝõÝöÝø',
  '-125': 'V,V.',
  '-120': 'ATPAPÀPÁPÂPÃPÄPÅT,T.TATaTeToTrTuTwTyTÀTÁTÂTÃTÄTÅTàTáTâTäTåTéTêTëTòTóTôTöTøTùTúTûTüTýÀTÁTÂTÃTÄTÅT',
  '-110': 'LTLVYAYuYÀYÁYÂYÃYÄYÅYùYúYûYüÝAÝuÝÀÝÁÝÂÝÃÝÄÝÅÝùÝúÝûÝü',
  '-100': ',’,”.’.”AYAÝy,y.ÀYÀÝÁYÁÝÂYÂÝÃYÃÝÄYÄÝÅYÅÝý,ý.ÿ,ÿ.Ÿ,Ÿ.',
  '-95': 'ø,ø.',
  '-90': ' Y ÝDYDÝ\u00a0Y\u00a0Ý',
  '-85': 'YOYÒYÓYÔYÕYÖYØÝOÝÒÝÓÝÔÝÕÝÖÝØøx',
  '-80': 'FAFÀFÁFÂFÃFÄFÅV-VAVeVoV\u00adVÀVÁVÂVÃVÄVÅVèVéVêVëVòVóVôVõVöVøW,W.v,v.',
  '-70': 'AVD,D.DVLWOYOÝVaVuVàVáVâVãVäVåVùVúVûVüÀVÁVÂVÃVÄVÅVÒYÒÝÓYÓÝÔYÔÝÕYÕÝÖYÖÝØYØÝÝãøvøwøyøýøÿøŸ’ ’\u00a0',
  '-60': ' ‘. .\u00a0OXTãTèTõTÿTŸY:Y;w,w.\u00a0‘ÒXÓXÔXÕXÖXØXÝ:Ý;',
  '-57': '‘‘’’',
  '-55': 'øaøbøcødøeøføgøhøiøjøkølømønøoøpøqørøsøtøuøzøàøáøâøãøäøåøçøèøéøêøëøìøíøîøïøñøòøóøôøõøöøøøùøúøûøüøšøž',
  '-50':
    ' T V: :\u00a0; ;\u00a0AUAWAÙAÚAÛAÜFaFàFáFâFãFäFåKOKyKÒKÓKÔKÕKÖKØKýKÿKŸOVPePoPèPéPêPëPòPóPôPõPöPøRVRYRÝWAWÀWÁWÂWÃWÄWÅr,r.\u00a0T\u00a0VÀUÀWÀÙÀÚÀÛÀÜÁUÁWÁÙÁÚÁÛÁÜÂUÂWÂÙÂÚÂÛÂÜÃUÃWÃÙÃÚÃÛÃÜÄUÄWÄÙÄÚÄÛÄÜÅUÅWÅÙÅÚÅÛÅÜÒVÓVÔVÕVÖVØV’d’r’s’š',
  '-45': 'Fr',
  '-40':
    ' WAvAwAyAýAÿAŸDADWDÀDÁDÂDÃDÄDÅKeKoKèKéKêKëKòKóKôKõKöKøO,O.OTPaPàPáPâPãPäPåRURÙRÚRÛRÜTOTÒTÓTÔTÕTÖTØU,U.UAUÀUÁUÂUÃUÄUÅV:V;VGVOVÒVÓVÔVÕVÖVØW-WaW\u00adWàWáWâWãWäWåb,b.o,o.\u00a0WÀvÀwÀyÀýÀÿÀŸÁvÁwÁyÁýÁÿÁŸÂvÂwÂyÂýÂÿÂŸÃvÃwÃyÃýÃÿÃŸÄvÄwÄyÄýÄÿÄŸÅvÅwÅyÅýÅÿÅŸÒ,Ò.ÒTÓ,Ó.ÓTÔ,Ô.ÔTÕ,Õ.ÕTÖ,Ö.ÖTØ,Ø.ØTÙ,Ù.ÙAÙÀÙÁÙÂÙÃÙÄÙÅÚ,Ú.ÚAÚÀÚÁÚÂÚÃÚÄÚÅÛ,Û.ÛAÛÀÛÁÛÂÛÃÛÄÛÅÜ,Ü.ÜAÜÀÜÁÜÂÜÃÜÄÜÅò,ò.ó,ó.ô,ô.õ,õ.ö,ö.” ”\u00a0',
  '-35': 'p,p.',
  '-30':
    ' “ACAGAOAQAuAÇAÒAÓAÔAÕAÖAØAùAúAûAüC,C.FeFoFèFéFêFëFòFóFôFõFöFøJ,J.KuKùKúKûKüLyLýLÿLŸOWRTRWWeWoWuWèWéWêWëWòWóWôWõWöWøWùWúWûWüayaýaÿaŸevexf,f.fafefofàfáfâfãfäfåfèféfêfëfòfófôfõföføhyhýhÿhŸoxoyoýoÿoŸpypýpÿpŸswxexèxéxêxë\u00a0“ÀCÀGÀOÀQÀuÀÇÀÒÀÓÀÔÀÕÀÖÀØÀùÀúÀûÀüÁCÁGÁOÁQÁuÁÇÁÒÁÓÁÔÁÕÁÖÁØÁùÁúÁûÁüÂCÂGÂOÂQÂuÂÇÂÒÂÓÂÔÂÕÂÖÂØÂùÂúÂûÂüÃCÃGÃOÃQÃuÃÇÃÒÃÓÃÔÃÕÃÖÃØÃùÃúÃûÃüÄCÄGÄOÄQÄuÄÇÄÒÄÓÄÔÄÕÄÖÄØÄùÄúÄûÄüÅCÅGÅOÅQÅuÅÇÅÒÅÓÅÔÅÕÅÖÅØÅùÅúÅûÅüÇ,Ç.ÒWÓWÔWÕWÖWØWàyàýàÿàŸáyáýáÿáŸâyâýâÿâŸãyãýãÿãŸäyäýäÿäŸåyåýåÿåŸèvèxévéxêvêxëvëxòxòyòýòÿòŸóxóyóýóÿóŸôxôyôýôÿôŸõxõyõýõÿõŸöxöyöýöÿöŸšw',
  '-25': 'vavevovàvávâvãvävåvèvévêvëvòvóvôvõvövø',
  '-20':
    'B,B.JAJaJuJÀJÁJÂJÃJÄJÅJàJáJâJãJäJåJùJúJûJüOAOÀOÁOÂOÃOÄOÅRORÒRÓRÔRÕRÖRØS,S.T:T;WOWyWÒWÓWÔWÕWÖWØWýWÿWŸYiYíavawblbubvbybùbúbûbübýbÿbŸckeweyeýeÿeŸkekokèkékêkëkòkókôkõkökønvyayeyoyàyáyâyãyäyåyèyéyêyëyòyóyôyõyöyøÒAÒÀÒÁÒÂÒÃÒÄÒÅÓAÓÀÓÁÓÂÓÃÓÄÓÅÔAÔÀÔÁÔÂÔÃÔÄÔÅÕAÕÀÕÁÕÂÕÃÕÄÕÅÖAÖÀÖÁÖÂÖÃÖÄÖÅØAØÀØÁØÂØÃØÄØÅÝiÝíàvàwáváwâvâwãvãwäväwåvåwçkèwèyèýèÿèŸéwéyéýéÿéŸêwêyêýêÿêŸëwëyëýëÿëŸñvýaýeýoýàýáýâýãýäýåýèýéýêýëýòýóýôýõýöýøÿaÿeÿoÿàÿáÿâÿãÿäÿåÿèÿéÿêÿëÿòÿóÿôÿõÿöÿøŠ,Š.ŸaŸeŸoŸàŸáŸâŸãŸäŸåŸèŸéŸêŸëŸòŸóŸôŸõŸöŸø',
  '-15': 'c,e,e.mymýmÿmŸnynýnÿnŸovows,s.wawàwáwâwãwäwåzezozèzézêzëzòzózôzõzözøç,è,è.é,é.ê,ê.ë,ë.ñyñýñÿñŸòvòwóvówôvôwõvõwövöwš,š.žežožèžéžêžëžòžóžôžõžöžø',
  '-10': 'BUBÙBÚBÛBÜQUQÙQÚQÛQÜbbgrmumùmúmûmünunùnúnûnüraràrárârãräråwewowèwéwêwëwòwówôwõwöwøñuñùñúñûñü',
};
const LARGURAS_NEGRITO = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556,
  722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611,
  556, 778, 556, 556, 500, 389, 280, 389, 584, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722,
  722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278,
  278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556, 1000, 944, 667, 556, 556, 611, 500, 556, 333, 333, 556, 1000, 278, 278, 278, 500, 500, 500, 556, 556, 350, 1000, 1000, 333,
  333, 556, 1000,
];
const AJUSTES_NEGRITO: Record<string, string> = {
  '10': 'e,gegègégêgërvryrýrÿrŸzezèzézêzëè,é,ê,ë,žežèžéžêžë',
  '20': 'Q,Q.e.rtè.é.ê.ë.',
  '30': 'f’f”',
  '-140': 'L’L”',
  '-120': ' Y Ý,’,”.’.”LYLÝP,P.T-T\u00adV,V.\u00a0Y\u00a0Ý',
  '-110': 'AYAÝLVYAYÀYÁYÂYÃYÄYÅÀYÀÝÁYÁÝÂYÂÝÃYÃÝÄYÄÝÅYÅÝÝAÝÀÝÁÝÂÝÃÝÄÝÅ',
  '-100': ' TF,F.PAPÀPÁPÂPÃPÄPÅY,Y.YoYuYòYóYôYõYöYøYùYúYûYü\u00a0TÝ,Ý.ÝoÝuÝòÝóÝôÝõÝöÝøÝùÝúÝûÝü',
  '-90': 'ATLTTATuTÀTÁTÂTÃTÄTÅTùTúTûTüVoVòVóVôVõVöVøYaYàYáYâYãYäYåÀTÁTÂTÃTÄTÅTÝaÝàÝáÝâÝãÝäÝå',
  '-80': ' V W “AVFAFÀFÁFÂFÃFÄFÅLWT,T.TaToTrTàTáTâTãTäTåTòTóTôTõTöTøV-VAV\u00adVÀVÁVÂVÃVÄVÅW,W.YeYèYéYêYëv,v.y,y.\u00a0V\u00a0W\u00a0“ÀVÁVÂVÃVÄVÅVÝeÝèÝéÝêÝëý,ý.ÿ,ÿ.Ÿ,Ÿ.’ ’d’\u00a0” ”\u00a0',
  '-70': 'DYDÝOYOÝYOYÒYÓYÔYÕYÖYØÒYÒÝÓYÓÝÔYÔÝÕYÕÝÖYÖÝØYØÝÝOÝÒÝÓÝÔÝÕÝÖÝØ',
  '-60': ' ‘AWTeTwTyTèTéTêTëTýTÿTŸVaVuVàVáVâVãVäVåVùVúVûVüWAWoWÀWÁWÂWÃWÄWÅWòWóWôWõWöWør,r.\u00a0‘ÀWÁWÂWÃWÄWÅW’s’š',
  '-50':
    'AGAUAÙAÚAÛAÜOAOVOWOXOÀOÁOÂOÃOÄOÅRVRYRÝUAUÀUÁUÂUÃUÄUÅVGVOVeVÒVÓVÔVÕVÖVØVèVéVêVëY:Y;ÀGÀUÀÙÀÚÀÛÀÜÁGÁUÁÙÁÚÁÛÁÜÂGÂUÂÙÂÚÂÛÂÜÃGÃUÃÙÃÚÃÛÃÜÄGÄUÄÙÄÚÄÛÄÜÅGÅUÅÙÅÚÅÛÅÜÒAÒVÒWÒXÒÀÒÁÒÂÒÃÒÄÒÅÓAÓVÓWÓXÓÀÓÁÓÂÓÃÓÄÓÅÔAÔVÔWÔXÔÀÔÁÔÂÔÃÔÄÔÅÕAÕVÕWÕXÕÀÕÁÕÂÕÃÕÄÕÅÖAÖVÖWÖXÖÀÖÁÖÂÖÃÖÄÖÅØAØVØWØXØÀØÁØÂØÃØÄØÅÙAÙÀÙÁÙÂÙÃÙÄÙÅÚAÚÀÚÁÚÂÚÃÚÄÚÅÛAÛÀÛÁÛÂÛÃÛÄÛÅÜAÜÀÜÁÜÂÜÃÜÄÜÅÝ:Ý;',
  '-46': '‘‘’’',
  '-45': 'WuWùWúWûWü',
  '-40':
    ', ,\u00a0. .\u00a0: :\u00a0; ;\u00a0ACAOAQAvAÇAÒAÓAÔAÕAÖAØDADVDWDÀDÁDÂDÃDÄDÅKyKýKÿKŸO,O.OTPoPòPóPôPõPöPøRWT:T;TOTÒTÓTÔTÕTÖTØV:V;W-WaW\u00adWàWáWâWãWäWånvw,w.ÀCÀOÀQÀvÀÇÀÒÀÓÀÔÀÕÀÖÀØÁCÁOÁQÁvÁÇÁÒÁÓÁÔÁÕÁÖÁØÂCÂOÂQÂvÂÇÂÒÂÓÂÔÂÕÂÖÂØÃCÃOÃQÃvÃÇÃÒÃÓÃÔÃÕÃÖÃØÄCÄOÄQÄvÄÇÄÒÄÓÄÔÄÕÄÖÄØÅCÅOÅQÅvÅÇÅÒÅÓÅÔÅÕÅÖÅØÒ,Ò.ÒTÓ,Ó.ÓTÔ,Ô.ÔTÕ,Õ.ÕTÖ,Ö.ÖTØ,Ø.ØTñv’r',
  '-35': 'KoKòKóKôKõKöKøWeWèWéWêWë',
  '-30':
    'AuAwAyAùAúAûAüAýAÿAŸBABÀBÁBÂBÃBÄBÅD,D.KOKuKÒKÓKÔKÕKÖKØKùKúKûKüLyLýLÿLŸPaPePàPáPâPãPäPåPèPéPêPëU,U.mymýmÿmŸoxvovòvóvôvõvövøyayàyáyâyãyäyåÀuÀwÀyÀùÀúÀûÀüÀýÀÿÀŸÁuÁwÁyÁùÁúÁûÁüÁýÁÿÁŸÂuÂwÂyÂùÂúÂûÂüÂýÂÿÂŸÃuÃwÃyÃùÃúÃûÃüÃýÃÿÃŸÄuÄwÄyÄùÄúÄûÄüÄýÄÿÄŸÅuÅwÅyÅùÅúÅûÅüÅýÅÿÅŸÙ,Ù.Ú,Ú.Û,Û.Ü,Ü.òxóxôxõxöxøxýaýàýáýâýãýäýåÿaÿàÿáÿâÿãÿäÿåŸaŸàŸáŸâŸãŸäŸå',
  '-25': 'yoyòyóyôyõyöyøýoýòýóýôýõýöýøÿoÿòÿóÿôÿõÿöÿøŸoŸòŸóŸôŸõŸöŸø',
  '-20':
    'FaFàFáFâFãFäFåJ,J.JAJuJÀJÁJÂJÃJÄJÅJùJúJûJüRORTRURÒRÓRÔRÕRÖRØRÙRÚRÛRÜWOWyWÒWÓWÔWÕWÖWØWýWÿWŸayaýaÿaŸbubvbybùbúbûbübýbÿbŸckclfofòfófôfõföføhyhýhÿhŸmumùmúmûmünynýnÿnŸovoyoýoÿoŸr-rcrdrorqr\u00adrçròrórôrõrörøvavàvávâvãvävåwowòwówôwõwöwøàyàýàÿàŸáyáýáÿáŸâyâýâÿâŸãyãýãÿãŸäyäýäÿäŸåyåýåÿåŸçkçlñyñýñÿñŸòvòyòýòÿòŸóvóyóýóÿóŸôvôyôýôÿôŸõvõyõýõÿõŸövöyöýöÿöŸøvøyøýøÿøŸ’l’v',
  '-15': 'KeKèKéKêKëavawdvdwdydýdÿdŸevewexeyeýeÿeŸkokòkókôkõkökølwlylýlÿlŸowpypýpÿpŸrgrsršswàvàwáváwâvâwãvãwäväwåvåwèvèwèxèyèýèÿèŸévéwéxéyéýéÿéŸêvêwêxêyêýêÿêŸëvëwëxëyëýëÿëŸòwówôwõwöwøwšw',
  '-10': 'BUBÙBÚBÛBÜQUQÙQÚQÛQÜW:W;agblchcycýcÿcŸddf,f.fefèféfêfëggnunùnúnûnüxexèxéxêxëyeyèyéyêyëàgágâgãgägågçhçyçýçÿçŸñuñùñúñûñüýeýèýéýêýëÿeÿèÿéÿêÿëŸeŸèŸéŸêŸë',
};

interface Metricas {
  larguras: Map<string, number>;
  ajustes: Map<string, number>;
}

function metricasDe(larguras: readonly number[], ajustes: Readonly<Record<string, string>>): Metricas {
  const caracteres = [...CARACTERES];
  const pares = new Map<string, number>();
  for (const [ajuste, lista] of Object.entries(ajustes)) {
    const cs = [...lista];
    for (let i = 0; i + 1 < cs.length; i += 2) pares.set(cs[i]! + cs[i + 1]!, Number(ajuste));
  }
  return { larguras: new Map(caracteres.map((ch, i) => [ch, larguras[i]!])), ajustes: pares };
}

let metricas: Record<FontePdf, Metricas> | null = null;

/**
 * Largura do texto no PDF, em pontos, como o pdf-lib mede (`widthOfTextAtSize`): o texto já passado por `textoWinAnsi`;
 * o caractere fora da WinAnsi (que o pdf-lib recusa) mede como o "?" que a troca põe no lugar.
 */
export const medirTextoPdf: MedidaTextoPdf = (texto, fonte, tamanho) => {
  metricas ??= { regular: metricasDe(LARGURAS_REGULAR, AJUSTES_REGULAR), negrito: metricasDe(LARGURAS_NEGRITO, AJUSTES_NEGRITO) };
  const m = metricas[fonte];
  const cs = Array.from(texto, (ch) => (m.larguras.has(ch) ? ch : '?'));
  let soma = 0;
  for (let i = 0; i < cs.length; i++) soma += m.larguras.get(cs[i]!)! + (i + 1 < cs.length ? (m.ajustes.get(cs[i]! + cs[i + 1]!) ?? 0) : 0);
  return soma * (tamanho / 1000);
};

/**
 * Menor avanço de um caractere das fontes padrão, em fração do tamanho (o do apóstrofo seguido de espaço, com o ajuste
 * do par, é 0,152): o texto com mais caracteres do que cabem com esse avanço não cabe, e o corte nem mede o resto.
 */
const MENOR_AVANCO = 0.15;

/**
 * O texto que cabe em `max` pontos, como o PDF o imprime (o PDF da API corta com esta função): inteiro quando cabe (em
 * WinAnsi, com a quebra de linha como espaço); senão, como o legado, o maior começo que cabe com as reticências, sem o
 * espaço do fim, ou "" quando nem uma letra cabe. Busca binária no comprimento, medindo no máximo o que cabe com o
 * MENOR_AVANCO (um texto de 20.000 letras custa umas dez medidas curtas, e não uma medida do texto inteiro por letra
 * tirada). `largura`: a medida do texto na fonte e no `tamanho` em que ele sai.
 */
export function cortarTextoPdf(texto: string, max: number, largura: (texto: string) => number, tamanho: number = PAGINA_PDF.corpo): string {
  const teto = Math.max(0, Math.floor(max / (MENOR_AVANCO * tamanho))) + 1;
  const t = textoWinAnsi(texto.length > 2 * teto ? texto.slice(0, 2 * teto) : texto).replace(/\n/g, ' ');
  if (t.length <= teto && largura(t) <= max) return t;
  let cabe = 0;
  let naoCabe = Math.min(t.length, teto) + 1;
  while (naoCabe - cabe > 1) {
    const meio = Math.floor((cabe + naoCabe) / 2);
    if (largura(`${t.slice(0, meio)}…`) <= max) cabe = meio;
    else naoCabe = meio;
  }
  return cabe > 0 ? `${t.slice(0, cabe).trimEnd()}…` : '';
}

/** As larguras sem colisão já medidas com `medirTextoPdf` (as listas de rótulos do catálogo não mudam). */
const SEM_COLISAO = new Map<string, number>();

/**
 * A menor largura de texto (sem o espaço da célula) em que os textos, no corpo das linhas e cortados como o PDF corta
 * (`cortarTextoPdf`), saem todos diferentes: mais estreita que isso, dois rótulos de uma enumeração saem iguais ("Ensino
 * fundamental EJA…" para as séries iniciais e as finais). 0 com menos de dois textos diferentes.
 */
export function larguraSemColisaoPdf(textos: readonly string[], medir: MedidaTextoPdf = medirTextoPdf): number {
  const lista = [...new Set(textos.map((t) => textoWinAnsi(t).replace(/\n/g, ' ')))];
  if (lista.length < 2) return 0;
  const chave = medir === medirTextoPdf ? lista.join('\u0000') : null;
  const medida = chave === null ? undefined : SEM_COLISAO.get(chave);
  if (medida !== undefined) return medida;
  const largura = (t: string) => medir(t, 'regular', PAGINA_PDF.corpo);
  // O corte de um texto só muda quando a largura passa pela de um começo dele com as reticências ou pela dele inteiro.
  const marcos = [...new Set(lista.flatMap((t) => [largura(t), ...Array.from({ length: t.length }, (_, n) => largura(`${t.slice(0, n + 1)}…`))]))].sort((a, b) => a - b);
  const diferentes = (max: number) => new Set(lista.map((t) => cortarTextoPdf(t, max, largura))).size === lista.length;
  // Os textos que saem diferentes continuam diferentes com mais largura; no maior marco, saem todos inteiros.
  let de = 0;
  let ate = marcos.length - 1;
  while (de < ate) {
    const meio = Math.floor((de + ate) / 2);
    if (diferentes(marcos[meio]!)) ate = meio;
    else de = meio + 1;
  }
  if (chave !== null) SEM_COLISAO.set(chave, marcos[de]!);
  return marcos[de]!;
}

/** O maior texto do valor com máscara (para a coluna não cortá-lo). */
const AMOSTRA_MASCARA: Record<MascaraCampo, string> = { cpf: '000.000.000-00', cns: '000 0000 0000 0000', telefone: '(00) 00000-0000', cep: '00000-000' };

/** Formato do valor de uma coluna (`ColunaResultado`): com a unidade do número e a granularidade do grupo por data ("03/2031" no grupo por mês). */
export type FormatoColunaPdf = FormatoValor & { unidadeMedida?: string; granularidade?: Granularidade | null };

/**
 * O maior texto do valor de formato fixo (as datas pela granularidade do grupo; o número até 99.999, com as casas e o
 * "%"); o texto livre (nome, enumeração, código sem máscara) não tem: a coluna dele segue o peso e corta com reticências.
 */
export function amostrasDoValorPdf(f: FormatoColunaPdf | undefined): string[] {
  if (!f) return [];
  const data = f.granularidade === 'ano' ? '0000' : f.granularidade === 'mes' ? '00/0000' : '00/00/0000';
  switch (f.tipo) {
    case 'data':
      return [data];
    case 'data_hora':
      return [f.granularidade ? data : `${data} 00:00`];
    case 'hora':
      return ['00:00'];
    case 'booleano':
      return ['Sim', 'Não'];
    case 'numero': {
      const casas = f.casasDecimais ?? 0;
      return [`00.000${casas > 0 ? `,${'0'.repeat(casas)}` : ''}${f.unidadeMedida === '%' ? '%' : ''}`];
    }
    default:
      return f.mascara ? [AMOSTRA_MASCARA[f.mascara]] : [];
  }
}

/** A menor largura em que o título cabe inteiro em duas linhas (`PAGINA_PDF.linhasTituloColuna`), quebrando entre as palavras, no negrito do corpo. */
export function larguraDoTituloPdf(titulo: string, medir: MedidaTextoPdf = medirTextoPdf): number {
  const palavras = textoWinAnsi(titulo).split(/ +/).filter(Boolean);
  const largura = (ps: string[]) => medir(ps.join(' '), 'negrito', PAGINA_PDF.corpo);
  let menor = largura(palavras);
  for (let k = 1; k < palavras.length; k++) menor = Math.min(menor, Math.max(largura(palavras.slice(0, k)), largura(palavras.slice(k))));
  return menor;
}

/** As medidas de uma coluna, em pontos. */
export interface MinimasColunaPdf {
  /** O maior valor de formato fixo (com o prefixo e o sufixo da parte); 0 no texto livre. */
  valor: number;
  /** O título inteiro em duas linhas (`larguraDoTituloPdf`). */
  titulo: number;
  /** A mínima da coluna só pelo valor (com o espaço da célula e a folga); no texto livre, `PAGINA_PDF.pisoColuna`. */
  doValor: number;
  /** A mínima pelo valor e pelo título inteiro. */
  comTitulo: number;
}

/**
 * As larguras mínimas de uma coluna: a do valor de formato fixo (data, data e hora, hora, sim ou não, número e máscara
 * nunca saem cortados) e a do título inteiro em duas linhas; a do texto livre sem título que conte é o piso.
 * `formato`: o do valor da coluna de uma parte só (campo ou totalizador), com o `prefixo` e o `sufixo` dela; sem ele, a
 * coluna é de texto livre.
 */
export function minimasDaColunaPdf(coluna: { titulo: string; formato?: FormatoColunaPdf; prefixo?: string; sufixo?: string }, medir: MedidaTextoPdf = medirTextoPdf): MinimasColunaPdf {
  const { corpo, espacoCelula, pisoColuna, folgaAmostra } = PAGINA_PDF;
  const valor = Math.max(0, ...amostrasDoValorPdf(coluna.formato).map((a) => medir(textoWinAnsi(`${coluna.prefixo ?? ''}${a}${coluna.sufixo ?? ''}`), 'regular', corpo)));
  const titulo = larguraDoTituloPdf(coluna.titulo, medir);
  const minima = (w: number) => (w > 0 ? Math.max(pisoColuna, w + 2 * espacoCelula + folgaAmostra) : pisoColuna);
  return { valor, titulo, doValor: minima(valor), comTitulo: minima(Math.max(valor, titulo)) };
}

/** As mínimas que valeram na divisão da página: com o título, só as do valor ou nenhuma (só os pesos). */
export type MinimasUsadasPdf = 'com_titulo' | 'do_valor' | 'nenhuma';

/**
 * As mínimas de uma coluna para o valor de texto não sair cortado (só no layout do construtor, `LayoutColuna.valorInteiro`):
 * `inteiro`, com o valor inteiro (a enumeração com o maior rótulo, até um teto; o código de formato conhecido, como o
 * protocolo; o texto livre com umas 8 letras); `distinto`, com o valor cortado, mas nunca igual a outro (a enumeração
 * sem dois rótulos iguais); `legivel`, com o texto legível (umas 8 letras, ou o maior texto da enumeração, se menor), a
 * mínima da coluna que cede quando o valor sem colisão dela não cabe. 0 (ou ausentes): sem mínima pelo valor de texto.
 */
export interface MinimasDoTextoPdf {
  inteiro?: number;
  distinto?: number;
  legivel?: number;
}

/**
 * As mínimas que valem, da melhor divisão da página à pior (a primeira que cabe): o título inteiro em duas linhas e o
 * valor de texto inteiro; o título e o valor de texto sem colisão; o valor de texto sem colisão (o título corta); depois,
 * coluna a coluna, as que cedem o valor sem colisão (`largurasDasColunasPdf`); só o título; e só o valor de formato fixo.
 * O valor sem colisão vem antes do título: o título cortado sai uma vez, no cabeçalho, e o valor igual a outro, em toda
 * linha. Sem as mínimas do texto (o relatório fixo), a primeira, a segunda e a quarta são a mesma (só o título), a
 * terceira e a quinta também (só o valor de formato fixo), e nenhuma coluna cede: a divisão é a de antes, a validada
 * com o legado.
 */
const NIVEIS_DAS_MINIMAS: readonly { comTitulo: boolean; texto?: keyof MinimasDoTextoPdf }[] = [
  { comTitulo: true, texto: 'inteiro' },
  { comTitulo: true, texto: 'distinto' },
  { comTitulo: false, texto: 'distinto' },
  { comTitulo: true },
  { comTitulo: false },
];

/**
 * A largura de cada coluna pelos pesos (`LayoutColuna.largura`, no mínimo 0,1), com a mínima de cada uma: a coluna que
 * pelo peso fica abaixo da mínima fica na mínima, e o resto se divide pelos pesos entre as outras. As mínimas, da melhor
 * divisão à pior, até uma caber em `util` (NIVEIS_DAS_MINIMAS): com o título e o valor de texto inteiros (`texto`, só no
 * construtor); com o título e o valor de texto sem colisão; com o valor de texto sem colisão (o título corta com
 * reticências na segunda linha); coluna a coluna, quando o valor sem colisão de todas não cabe: a coluna que pede mais
 * largura para ele além da legível cede primeiro (fica com a `legivel`, e o texto dela pode sair igual a outro), as
 * outras ficam com a delas, e a cada coluna que cede vale o título e, sem espaço, o valor (uma enumeração de nomes longos
 * de começo igual, como os tipos de vaga que a instituição cadastra, não leva a página inteira para a divisão sem as
 * mínimas do texto); com o título; só as do valor de formato fixo; e, se nem essas cabem (colunas demais), só os pesos.
 * As larguras somam `util`.
 */
export function largurasDasColunasPdf(
  colunas: readonly { peso: number; minimas: Pick<MinimasColunaPdf, 'doValor' | 'comTitulo'>; texto?: MinimasDoTextoPdf }[],
  util: number,
): { larguras: number[]; minimas: MinimasUsadasPdf } {
  const pesos = colunas.map((c) => Math.max(0.1, c.peso));
  /** A divisão com a mínima de cada coluna (null quando as mínimas não cabem). */
  const dividir = (comTitulo: boolean, texto: (i: number) => number): { larguras: number[]; minimas: MinimasUsadasPdf } | null => {
    const minimas = colunas.map((c, i) => Math.max(comTitulo ? c.minimas.comTitulo : c.minimas.doValor, texto(i)));
    if (minimas.reduce((s, m) => s + m, 0) > util) return null;
    const fixas = new Set<number>();
    for (;;) {
      const livre = util - [...fixas].reduce((s, i) => s + minimas[i]!, 0);
      const soma = pesos.reduce((s, p, i) => (fixas.has(i) ? s : s + p), 0);
      const abaixo = pesos.flatMap((p, i) => (!fixas.has(i) && (livre * p) / soma < minimas[i]! ? [i] : []));
      if (!abaixo.length) return { larguras: pesos.map((p, i) => (fixas.has(i) ? minimas[i]! : (livre * p) / soma)), minimas: comTitulo ? 'com_titulo' : 'do_valor' };
      for (const i of abaixo) fixas.add(i);
    }
  };
  const doTexto = (i: number, nivel: keyof MinimasDoTextoPdf | undefined) => (nivel ? (colunas[i]!.texto?.[nivel] ?? 0) : 0);
  for (const nivel of NIVEIS_DAS_MINIMAS.slice(0, 3)) {
    const r = dividir(nivel.comTitulo, (i) => doTexto(i, nivel.texto));
    if (r) return r;
  }
  // Coluna a coluna: cede primeiro a que pede mais largura para o valor sem colisão além da legível.
  const cedem = colunas
    .map((_, i) => ({ i, alem: doTexto(i, 'distinto') - doTexto(i, 'legivel') }))
    .filter((c) => c.alem > 0)
    .sort((a, b) => b.alem - a.alem || a.i - b.i)
    .map((c) => c.i);
  for (let n = 1; n <= cedem.length; n++) {
    const cederam = new Set(cedem.slice(0, n));
    for (const comTitulo of [true, false]) {
      const r = dividir(comTitulo, (i) => doTexto(i, cederam.has(i) ? 'legivel' : 'distinto'));
      if (r) return r;
    }
  }
  for (const nivel of NIVEIS_DAS_MINIMAS.slice(3)) {
    const r = dividir(nivel.comTitulo, (i) => doTexto(i, nivel.texto));
    if (r) return r;
  }
  const soma = pesos.reduce((s, p) => s + p, 0);
  return { larguras: pesos.map((p) => (util * p) / soma), minimas: 'nenhuma' };
}
