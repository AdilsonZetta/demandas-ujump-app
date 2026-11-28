# Notificações Web Push

A função `ujump-push` guarda as inscrições e envia os avisos. O app só liga o aparelho. O Apps Script dispara os avisos de aprovação, conclusão e prazo.

## 1. SQL

No SQL Editor do projeto Supabase, rode o arquivo `supabase/migrations/20261128120000_push.sql`.

A tabela `push_subscriptions` fica com RLS ligado e sem políticas. Só a função, com a service role, lê e grava.

## 2. Segredos da função

```bash
supabase secrets set \
  VAPID_PRIVATE_KEY="cole a chave privada" \
  VAPID_SUBJECT="mailto:grupozettaoficial@gmail.com" \
  PUSH_SEND_SECRET="um segredo longo só seu" \
  VAPID_PUBLIC_KEY="BKaUNrBNcqDtie6KpOn2E4EzanrSNWvmFY2XuNMAAV_iAWJ2Tdx24jH8o68zw8vlg_HwBT2ulDgvC-eDYyDkjN8"
```

`VAPID_PUBLIC_KEY` é a mesma chave já publicada em `config.js`. O código usa esse valor se o segredo não existir.

## 3. Publicar a função

Na pasta do repositório, com o projeto já ligado (`supabase link`):

```bash
supabase functions deploy ujump-push --no-verify-jwt
```

`supabase/config.toml` também marca `verify_jwt = false`.

A URL fica `https://<ref>.supabase.co/functions/v1/ujump-push`. Cole esse endereço em `config.js`, no campo `pushApiUrl`, e publique o site de novo.

## 4. Apps Script

Nas propriedades do script:

- `PUSH_API_URL` = a URL da função
- `PUSH_SEND_SECRET` = o mesmo valor do segredo `PUSH_SEND_SECRET`

Rode `instalarGatilhos` uma vez. Ela cria o gatilho de 10 minutos para `verificarNovidades`. Sem essas duas propriedades, `notify_` não faz nada e o restante do script segue igual.

## Ações

- `subscribe` grava ou atualiza o aparelho
- `unsubscribe` remove pelo endpoint
- `test` manda um aviso só para aquele endpoint, no máximo um por minuto
- `send` exige o cabeçalho `x-push-secret` e avisa todo mundo. Inscrições 404 ou 410 são apagadas

## Alternativa: segredos em tabela

Se não der para definir os segredos da função, rode também `supabase/migrations/20261128121000_push_config.sql` e insira as quatro chaves (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_SEND_SECRET`) em `public.push_config` direto no SQL Editor. A função lê primeiro o ambiente e depois essa tabela. A tabela tem RLS ligado e sem políticas, e os valores nunca vão para o repositório.
