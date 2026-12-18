# @omnisaude/ai-engine

Camada de IA do OmniSaúde: IA que monta relatórios (a especificação do construtor, nunca SQL), guarda do SQL de leitura dos relatórios, copiloto de prescrição, linhas de cuidado, leitura de documentos (OCR), ditado clínico (Speech-to-SOAP) e comandos de voz.

Tudo o que é regra clínica ou de segurança roda **localmente e de forma determinística**. O modelo de linguagem só entra onde precisa interpretar linguagem ou imagem (montar a especificação de um relatório, ler um documento, organizar um ditado), e sempre por trás da interface `LlmClient`.

## Módulos

| Módulo | O que faz | Usa IA? |
|---|---|---|
| `sql-guard` | Valida o SQL com o parser real do PostgreSQL (libpg-query, PG 18) e pagina: a segunda barreira do SQL que o compilador dos relatórios gera | Não |
| `relatorios-ia` | Pedido do gestor (mascarado) → especificação do construtor de relatórios, conferida pela mesma validação da tela; nunca SQL | Sim |
| `relatorios-ia-simulado` | Modelo simulado da IA de relatórios: respostas roteirizadas para pedidos de exemplo, sem provedor (só fora da produção) | Não |
| `clinical-copilot` | Interações, alergias e reatividade cruzada, função renal, gestação, idade, condições, duplicidade, dose máxima | Não |
| `protocols` | CID-10/CIAP-2 → protocolo do Ministério da Saúde + exames SIGTAP | Não |
| `ocr` | Imagem do documento → dados do cadastro; heurística para texto de OCR comum; validação | Opcional |
| `speech-to-soap` | Transcrição → Subjetivo/Objetivo/Avaliação/Plano + sinais vitais | Opcional |
| `stt` | Transcrição de áudio gravado em servidor Whisper autohospedado | Não (modelo local) |
| `voice-commands` | "chamar paciente", "prescrever dipirona 500 mg de 6 em 6 horas", "emitir atestado" | Não |

## Uso

```ts
import {
  AnthropicLlmClient, FakeLlmClient, montarEspecificacaoComIa, validateBiQuery,
  analyzePrescription, suggestCarePathway, LlmDocumentExtractor, parseDocumentText,
  validateExtraction, structureSoap, heuristicSoap, parseVoiceCommand,
} from '@omnisaude/ai-engine';

// IA de relatórios: vão ao modelo o catálogo do usuário, a data, as unidades, os tipos de vaga e o pedido mascarado,
// nunca linha de dado.
// mascararPedido e catalogoPermitido vêm de @omnisaude/shared/relatorios (docs/RELATORIOS.md, "IA que monta a especificação").
const pedido = mascararPedido('faltas por profissional no mês passado');
const r = await montarEspecificacaoComIa({
  llm: new AnthropicLlmClient(),
  fontes: catalogoPermitido(permissoes, { chaves }),
  chaves,
  hoje: '2026-12-13',
  fuso: 'America/Araguaina',
  pedido: { texto: pedido.texto, substituicoes: pedido.substituicoes },
});
// r.situacao: MONTADO, FORA_DO_ESCOPO, ESCLARECER, NAO_MONTOU, RECUSADO, INDISPONIVEL ou DEMOROU.
// Em MONTADO, r.especificacao passou por validarEspecificacao; a tela revisa e executa pelo caminho de sempre.

// Copiloto de prescrição
const analysis = analyzePrescription({
  newItems: [{ name: 'Ibuprofeno 600 mg', dose: '600 mg', frequency: '8/8h' }],
  currentMedications: [{ name: 'Varfarina 5 mg' }],
  allergies: ['Dipirona'],
  conditions: ['I10'],
  labs: [{ code: 'CREATININA', value: 1.4, unit: 'mg/dL', collectedAt: '2026-10-01' }],
  patient: { ageYears: 72, sex: 'F' },
});
analysis.requiresJustification; // true se houver alerta GRAVE

// Linha de cuidado (informe o sistema: "K86" é HAS no CIAP-2 e doença do pâncreas na CID-10)
suggestCarePathway('E11.9');          // DM2 + exames SIGTAP
suggestCarePathway('K86', 'CIAP2');   // HAS

// Documento
const doc = await new LlmDocumentExtractor(llm).extract({ data: base64, mediaType: 'image/jpeg' });
const { data, issues, valid } = validateExtraction(doc);

// Ditado
await structureSoap(transcricao, { llm });  // sem llm, usa heuristicSoap
parseVoiceCommand('chamar próximo');         // { intent: 'CHAMAR_PROXIMO' }
```

`FakeLlmClient` aceita respostas roteirizadas (ou uma função) e valida cada uma contra o schema: serve para testes e para subir o sistema sem chave de API.

## Configuração

| Variável | Uso |
|---|---|
| `ANTHROPIC_API_KEY` | Credencial do `AnthropicLlmClient` (o SDK também aceita `ANTHROPIC_AUTH_TOKEN` e perfis do `ant auth login`). |
| `OMNI_AI_MODEL` | Modelo; padrão `claude-opus-5-5`. |

O `AnthropicLlmClient`:

- usa **saída estruturada** (`client.beta.messages.parse` + `betaZodOutputFormat`), então toda resposta chega validada pelo schema Zod;
- define `output_config.effort` explicitamente por tarefa (`low` para OCR e SOAP, `medium` para a IA de relatórios); o pensamento adaptativo é o padrão do modelo e não é configurado;
- marca o prompt de sistema para **cache** (`cache_control: ephemeral`), já que ele é estável por tarefa e por tenant;
- liga o **fallback no servidor** para recusas por política (`fallbacks: "default"` com o beta `server-side-fallback-2026-07-01`). Desligue com `serverSideFallback: false` (ex.: em Bedrock/Vertex, onde o parâmetro não existe);
- trata `stop_reason: "refusal"` (`LlmRefusalError`) e `max_tokens` (`LlmOutputError`) antes de ler a resposta, e converte erros do SDK em `LlmUnavailableError` com `retryable`.

## LGPD: o que sai do ambiente do tenant

| Recurso | Enviado ao provedor de IA | Observação |
|---|---|---|
| IA de relatórios | Catálogo de campos do usuário (nomes, tipos, descrições), as unidades (nome, CNES e código do sistema anterior) e os tipos de vaga que ele pode usar e o pedido, com CPF, CNS, telefone e e-mail mascarados | **Nenhum dado de paciente.** A especificação é validada e executada localmente. |
| OCR com IA | **Imagem do documento** do cidadão | Dado pessoal. Ativar só com base legal e contrato com o operador; há o caminho sem IA (`parseDocumentText` sobre OCR local). |
| Speech-to-SOAP com IA | **Transcrição da consulta** | Dado pessoal sensível (saúde). Mesma ressalva; sem IA usa `heuristicSoap`. |
| STT (Whisper) | Nada: o servidor é autohospedado na rede do tenant | — |
| Copiloto, protocolos, comandos de voz, sql-guard | Nada | Regras locais. |

A API deve oferecer uma **chave por tenant** (e idealmente por recurso) para ligar ou desligar o envio de dados pessoais ao provedor, registrar cada chamada na trilha de auditoria (`task`, modelo devolvido em `StructuredResponse.model`) e nunca enviar mais do que o necessário.

## Guarda do SQL (`sql-guard`)

Nenhum SQL vem da IA nem do navegador: o compilador dos relatórios monta o SQL com os nomes do mapa da API e os valores
como parâmetros, e o `validateBiQuery` é a segunda barreira dele. Aceita apenas **uma** instrução `SELECT` e percorre a
árvore inteira com **listas de permissão**:

- tipos de nó do parser (qualquer construção desconhecida é recusada: `XmlExpr`, `ColumnDef`, `LockingClause`, comandos...; `ParamRef` só com `allowParams`, que o compilador dos relatórios liga);
- relações: só as da lista (`allowedRelations`, as views `bi.rel_*` dos relatórios); nomes sem schema resolvem para `bi` (a execução precisa usar `search_path = bi`); CTEs respeitam o escopo do PostgreSQL (sem `RECURSIVE`, uma CTE não enxerga as posteriores, para que um nome não resolva para uma tabela real);
- funções (`DEFAULT_ALLOWED_FUNCTIONS`), operadores, tipos de conversão (`::regclass` é recusado) e funções SQL (`current_user` é recusado);
- sem `SELECT INTO`, `FOR UPDATE/SHARE`, CTEs com escrita, múltiplas instruções.

Depois de paginar (`SELECT * FROM (\n...\n) AS q LIMIT n OFFSET m`), o texto final é validado de novo. Mesmo assim, a execução deve ter defesa em profundidade: réplica de leitura, papel com `SELECT` apenas nas visões `bi`, `default_transaction_read_only`, `statement_timeout`.

## Limitações conhecidas

- **Base de conhecimento clínica é semente de desenvolvimento** (`KNOWLEDGE_BASE_VERSION = seed-dev-…`): cerca de 110 princípios ativos, ~20 regras de interação e regras de alergia, renais, gestação, idade e condições. Precisa ser revisada e ampliada pela Comissão de Farmácia e Terapêutica antes do uso clínico. Medicamentos não reconhecidos geram alerta `LEVE` para conferência manual.
- Doses: só a dose diária máxima de alguns fármacos, a partir de posologias simples ("1 g de 6/6h", "3x ao dia"); concentrações (`mg/mL`), doses por peso e pediatria não são calculadas.
- TFG por CKD-EPI 2021 (adultos, creatinina em mg/dL ou µmol/L); exames com mais de 180 dias são ignorados.
- **Códigos SIGTAP dos protocolos são semente**: devem ser conciliados com a tabela carregada pela sincronização mensal; exames sem código confirmado (urocultura, sorologias, espirometria) aparecem só no texto das recomendações.
- O parser de OCR sem IA é heurístico (layouts comuns de RG, CNH, Cartão SUS); a ordem pai/mãe na filiação sem rótulo segue a convenção do RG/CNH e deve ser conferida.
- `heuristicSoap` classifica por palavras-pista; ditados longos sem comandos de seção ficam melhores com IA.
- O `WhisperAsrProvider` foi escrito para a API do container `openai-whisper-asr-webservice`; outros servidores de STT precisam de outro provedor.
