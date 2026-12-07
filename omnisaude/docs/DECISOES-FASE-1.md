# Decisões da Fase 1

Registro das decisões tomadas com o usuário (rodadas de perguntas) e das decisões de baixo impacto tomadas na execução,
para não repetir a pergunta em outra sessão. Escopo e plano em [`FASE-1.md`](FASE-1.md); o que ficou congelado, em
[`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md).

## Rodada 1 (07/12/2026, depois do inventário)

| Assunto | Decisão | Efeito |
|---|---|---|
| Plano | Aprovado como está | Começa pela entrega 0 (base para uso real) e pela 1 (Pessoa) e segue a ordem: Agenda, Atendimento e encaminhamentos, relatórios fixos, construtor dinâmico, IA. Cada entrega é publicada com o resumo do que já pode ser usado |
| Dados do legado | A fonte ainda vai ser consultada | O importador nasce com um formato padrão (CSV ou planilha, com modelo por entidade); a leitura se adapta quando soubermos o que o legado entrega (cópia do banco, exportações ou relatórios) |
| Ambiente | Instituição própria da UNIRG na publicação atual (mm.api.br) | Separada da demonstração e sem simulador; cada entrega fica disponível no mesmo dia. Dados reais só entram depois de definido o encarregado de dados (LGPD) |
| IA de relatórios | Claude (Anthropic), enviando só o esquema dos relatórios e o texto do pedido, com CPF e CNS mascarados; nunca registros de pacientes | A IA de relatórios ganha interruptor e chave próprios; OCR, ditado e assistente do WhatsApp seguem desligados para a UNIRG |

## Decisões de execução (baixo impacto, reversíveis)

- Os documentos da fase ficam em `omnisaude/docs/` (`FASE-1.md`, `DECISOES-FASE-1.md`, `BACKLOG-FASE-2.md`), ao lado do
  cronograma e do STATUS.
- A UNIRG vê no menu só os módulos da Fase 1 (Pessoas, Agenda, Recepção, Atendimento, Encaminhamentos, Relatórios e a
  Administração); os demais módulos ficam fora do menu dela, sem mudar a demonstração.
- O BI conversacional (`/bi`), que hoje aceita SQL, fica fora do menu da UNIRG até a entrega 6, que o troca pela
  especificação validada.
- Cada entrega passa por uma revisão adversarial focada e uma rodada de correções (e não pelas várias rodadas da
  semana 27), para ganhar tempo sem abrir mão da verificação.
