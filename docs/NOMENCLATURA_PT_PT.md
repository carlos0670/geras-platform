# Nomenclatura PT-PT — geras-platform

Análise técnica de leitura, main `1d2dcf4` (2026-12-28).
Contagens por grep de palavra inteira em `src docs db README.md scripts tests`,
excluindo `package-lock.json` e `routeTree.gen.ts`. Incluem código, docs e testes;
a coluna "visível" indica onde o utilizador realmente lê o termo.

## Veredito

A conversão anterior já fez o grosso: utilizador (11), registar (50), registo (38),
morada (2), contacto, utente (250), lar (155), vencimento (23), ecrã, cêntimos.
Não há tela, usuário, celular, equipe, estoque, excluir, salvar, buscar,
funcionário, prontuário, leito, idoso, remédio, planilha, registrar, registro
nem contato. O que resta é uma lista curta e cirúrgica.

## Termos a corrigir no texto visível

| Termo atual | Ocorrências | Onde se vê | PT-PT correto | Nota |
|---|---:|---|---|---|
| salário | 5 | `StaffPanel.tsx` (3: cabeçalho, "Salário base", erro), `permission-labels.ts`, `docs/RBAC.md` | **vencimento** / **vencimento base** | Em PT-PT salário existe, mas na função pública e em RH formal usa-se vencimento; o próprio MODULE.md já diz vencimento. Inconsistência interna. |
| ponto (RH) | 76 no total | título do módulo "Equipa, Escala & Ponto", docs, mensagens; aba já se chama Presenças | **registo de presenças** / **picagem** | "Bater o ponto" é BR; em PT-PT pica-se / regista-se a presença. O código já usa "Sem pica", "picagem". Alinhar docs e título. |
| setor / setores | 38 / 17 | `TicketsPage.tsx` (15), labels, mensagens de erro, docs | **serviço** ou **área** | Setor é BR; PT-PT usa serviço/área/departamento. Decisão de Carlos: "área" é o mais neutro numa residência. |
| cuidador(es)/cuidadora(s) | 23/19/7/1 | `ScalePanel.tsx`, `PdaKioskPage.tsx`, seed, docs | **manter `Cuidador(es)` / `Cuidadoras responsáveis`** | Decisão da residência: manter `Cuidador(es)` e `Cuidadoras responsáveis` (não substituir automaticamente por "ajudante de ação direta"). |
| ticket(s) visível | parte de 131/223 | `TicketsPage.tsx` (17), mensagens de erro do service, nav | **pedido interno** / **ocorrência** | Anglicismo, não BR. Manter se a equipa já diz ticket; trocar só rótulos se quiserem PT puro. |
| stock visível | parte de 151 | "Valor em stock", "Stock baixo", aba stock | **existências** ou manter stock | Stock é corrente em PT-PT comercial. Existências é o termo contabilístico. Baixa prioridade. |
| cards | 6 | `TicketsPage.tsx`, `UI_STANDARDS.md` | **cartões** | Só comentários/docs, quase invisível. |
| endereço | 2 | `router.tsx` ("O endereço solicitado..."), README | **endereço** está certo para URL; **morada** para pessoa | Não corrigir o de URL. Verificar README. |
| solicitante | 2 | `TicketsPage.tsx`, teste | **requerente** / **quem pediu** | Solicitante é BR jurídico; PT-PT requerente. |
| senha | 3 | login ("nome de utilizador e a senha"), migração, SCHEMA | **palavra-passe** | PT-PT formal. Baixo risco, só texto. |
| e-mail | 5 | painéis RH/gestão/financeiro/clínica | **email** | PT-PT escreve email sem hífen. Uniformizar. |
| crachá | 10 | `StaffPanel.tsx`, PDA, docs | manter **crachá** | Correto em PT-PT. Não mexer. |
| ficha | 45 | docs e mensagens | **ficha** está certo; em RH talvez **processo individual** | Opcional. |
| cargo | 5 | `StaffPanel.tsx`, docs | **categoria** / **função** | Em PT-PT cargo é político; RH usa categoria profissional. |
| remarcar | 7 | `VacationPanel.tsx`, labels | **alterar** / **reagendar** | Remarcar férias soa BR; PT-PT alterar o período. |
| rejeitar | 8 | painéis, labels | **recusar** | Já coexiste recusar (24). Uniformizar para recusar. |
| baixa | 59 | RH/clínica | manter **baixa** | Correto PT-PT: baixa médica, estar de baixa. Não mexer. |
| folha | 67 | fecho da folha, folha de presença | **folha de presenças** ok; fecho talvez **fecho do período** | Folha de pagamento seria BR, mas aqui é folha de presenças, correto. |
| dashboard | 47 | permissões `dashboard.*`, testes | invisível; UI já diz Visão Geral | Não mexer, é identificador. |

## Identificadores internos: não mudar sem migração

Estes nomes vivem em BD, API, permissões, rotas e enums. Mudá-los por estética
quebra dados, sessões, links guardados e auditoria. Só com migração numerada,
compatibilidade temporária e testes.

- Rotas e abas: `/tickets`, `/login`, `tab=ponto`, `tab=stock`, `tab=ferias`.
- Permissões: `dashboard.*`, `tickets.*`, `rh.*`, `rececao.*`.
- Tabelas/colunas/enums: `attendance_records`, `ponto_kiosk`, `aguardando_confirmacao`,
  `pendente_rh`, estados `aberto/em_curso/concluido/cancelado`, setores como valores
  (`enfermagem`, `cuidados`, `manutencao`, `rececao`, `financeiro`, `rh`, `direcao`).
- Chaves de código: `salario` como key de coluna em `StaffPanel.tsx`, `stockCents`,
  `ticketId`, nomes de funções e tipos. Renomear só em refatoração com fachada.
- Auditoria e snapshots históricos: texto gravado não se reescreve.

Regra prática: muda-se o rótulo que o utilizador lê; o identificador fica.

## Glossário PT-PT da residência

| Evitar | Usar |
|---|---|
| salário | vencimento, vencimento base |
| bater o ponto, ponto | picar, registo de presenças, picagem |
| setor | área, serviço |
| ajudante de ação direta (troca automática) | manter **cuidador(es)** / **cuidadoras responsáveis** (decisão da residência) |
| solicitante | requerente, quem pediu |
| senha | palavra-passe |
| e-mail | email |
| cargo | categoria, função |
| remarcar férias | alterar o período de férias |
| rejeitar pedido | recusar pedido |
| cards | cartões |
| tela | ecrã |
| arquivo | ficheiro |
| usuário | utilizador |
| celular | telemóvel |
| equipe | equipa |
| estoque | stock, existências |
| excluir | eliminar, apagar |
| salvar | guardar |
| buscar | pesquisar |
| funcionário | colaborador, trabalhador |
| idoso, asilo | utente, residência sénior, lar, ERPI |
| prontuário | processo clínico, ficha do utente |
| leito | cama |
| remédio | medicamento, medicação |
| lanche | merenda |
| planilha | folha de cálculo |
| registrar, registro | registar, registo |
| contato, endereço (pessoa) | contacto, morada |
| gerência, gerente | direção, gestão |
| folha de pagamento, holerite | processamento salarial, recibo de vencimento |
| hora extra | trabalho suplementar (formal) ou horas extra (corrente) |
| banco de horas | banco de horas (também PT-PT) |
| atestado | atestado médico, baixa |
| mensalidade | mensalidade (certo), comparticipação familiar (ERPI) |
| banheiro | casa de banho |
| café da manhã | pequeno-almoço |

## Plano seguro por fases

1. **Só texto visível, risco zero (aplicado).** Salário→vencimento, senha→palavra-passe,
   e-mail→email, solicitante→requerente, rejeitar→recusar, remarcar→alterar,
   cards→cartões. Um commit, grep de confirmação, testes de invariante.
2. **Decisões de Carlos.** Setor→área/serviço muda a linguagem da casa inteira
   (só rótulos e textos; valores internos dos enums ficam). Para `cuidador(es)`,
   a decisão da residência já está fechada: **manter `Cuidador(es)` / `Cuidadoras responsáveis`**
   (não substituir automaticamente por "ajudante de ação direta").
3. **Docs e MODULE.md.** Alinhar título do RH e docs de ponto para registo de
   presenças/picagem, sem tocar em `tab=ponto` nem `ponto_kiosk`.
4. **Nunca sem migração.** Rotas, permissões, tabelas, enums, auditoria.
   Se um dia valer a pena, migração numerada com leitura dupla temporária.
5. **Trava futura.** Grep de termos proibidos no CI: tela, usuário, celular,
   equipe, estoque, excluir, salvar, buscar, funcionário, salário, setor,
   solicitante, senha, e-mail. Falha o build se voltarem. Qualquer verificação
   futura no CI deve inspecionar apenas strings visíveis de UI/mensagens ou
   ignorar identificadores internos (`key: 'salario'`, `tab=ponto`, valores de
   enum `'rejeitado'`/`'rejeitada'`, migrações históricas e ADRs) para evitar
   falsos positivos.

## Riscos

- Trocar rótulo sem trocar mensagem de erro cria inconsistência nova; fazer por
  termo em todo o repo visível de uma vez.
- Seed demo e testes têm texto esperado; atualizar junto ou os testes falham por
  texto, não por lógica.
- Cuidador e setor são identidade da equipa; mudar sem avisar gera estranheza
  maior que o benefício linguístico. Decisão humana, não automática.
