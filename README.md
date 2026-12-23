# Demandas

Interface visual adapted with unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.

PWA em português para acompanhar as demandas ativas de Eventos UJUMP no celular. O site é estático e lê a planilha pública ao abrir, ao tocar em Atualizar, ao puxar a lista e quando o app volta ao foco.

Grupo Zetta | Eventos UJUMP

Endereço publicado: https://adilsonzetta.github.io/demandas-ujump-app/

A lista é a aba Acompanhamento. Os números do topo vêm da aba Resumo. O CSV público não envia CORS; o app lê o endpoint gviz com `tqx=out:json;responseHandler:`, que responde JavaScript. O service worker busca a planilha na rede primeiro e só usa a última leitura quando não há conexão.

A aba **Aguardando aprovação** lê **Solicitações**. Gravar a decisão exige o Apps Script em `apps-script/`. O endereço `/exec` fica em `config.js`. Enquanto estiver vazio, os botões ficam desligados. Um pedido aprovado entra em Acompanhamento como o próximo `P-xx`, situação `A fazer`.

A aba **Financeiro** soma os créditos da coluna **Créditos estimados** em Realizadas (R$ 30 por crédito, ou o valor da célula `Valor por crédito` em Pagamentos) e desconta os pagamentos ativos.

A aba **Campanhas** mostra o tráfego pago. No topo da seção aparece o aviso de que campanhas e criativos são atualizados todos os dias às 9h (horário de Brasília), junto com a última atualização lida da planilha. O botão **Só campanhas ativas** deixa o resumo, o gráfico e a lista só com as campanhas cujo status mais recente no período é Ativa, e a escolha fica salva no aparelho. A campanha da conta CA - UjumpPark aparece como **Passaporte Mensal e Semanal**, aceitando também o nome antigo **Passaporte Semanal — 14 a 18/12**. Os criativos das campanhas com status Ativa vêm da aba **Criativos**, cruzando Conta e Campanha. Se a aba Criativos tiver a coluna **Conjunto**, o card agrupa os criativos por conjunto e mostra o nome do conjunto, sem misturar um conjunto desativado com o ativo. Na campanha Passaporte Mensal e Semanal, o conjunto Passaporte Semanal aparece como Desativado mesmo sem criativos na planilha, separado do conjunto ativo Passaporte Mensal Completo. Anúncios com o mesmo nome e o mesmo arquivo em conjuntos diferentes continuam visíveis em cada conjunto. A deduplicação de arquivo igual vale só dentro do mesmo conjunto. Se Conjunto estiver vazio, a tela mantém o agrupamento anterior. Se a aba Criativos ainda não existir, a tela de campanhas segue igual. Os arquivos ficam em `criativos/` e o GitHub Pages serve cada um em `https://adilsonzetta.github.io/demandas-ujump-app/criativos/<Arquivo>`.
