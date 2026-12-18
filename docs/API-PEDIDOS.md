# API de Pedidos

Você envia pedidos; quando forem faturados, recebe a nota de volta.

## Como funciona

1. **Antes de começar** cada vendedor recebe da empresa o endereço da API, a **sua** chave (`lto_...`) e, se pedir webhook, o segredo `whs_...`.
   Guarde a chave: ela não é mostrada de novo. A chave identifica o vendedor, por isso não existe campo de vendedor no pedido.
2. **Você envia o pedido** (`POST /pedidos`). Ele fica `RECEBIDO` enquanto conferimos o cliente (pelo CPF/CNPJ) e os seus códigos.
   Nessa fase você pode reenviar o mesmo `numero` para corrigir. Um código novo só atrasa o primeiro pedido em que aparece.
3. **O pedido entra no nosso sistema** e passa a `LANCADO`. A partir daqui não aceita mais alteração (`409`): fale com a empresa.
   **Faturado**, passa a `FATURADO`. Quando a NF-e é autorizada, o pedido ganha o bloco `nfe` (número, série, chave, protocolo).
   Se não for atendido, fica `CANCELADO`, com o motivo. Pedido `CANCELADO` reenviado com o mesmo número volta para `RECEBIDO` (a empresa confere antes de lançar).
4. **Você recebe a nota**: pelo webhook, se tiver, ou consultando `GET /faturados`. Recomendado usar a consulta mesmo com webhook, como garantia.

## Regras gerais

- Endereço: `https://SERVIDOR/api/v1` (informado junto com a chave)
- Toda chamada leva o cabeçalho `X-API-Key: lto_...` e usa JSON (`Content-Type: application/json`)
- Datas `AAAA-MM-DD`; valores em número com ponto (`25.9`), sem aspas
- Mande **os seus próprios códigos** de produto (`codigo` + `unidade`) e de condição de pagamento (`condicao`), sempre os mesmos. A empresa faz a correspondência com o cadastro dela.

## 1. Enviar pedido

`POST /pedidos` — um pedido por chamada. Reenviar o mesmo `numero` substitui o pedido enquanto estiver `RECEBIDO`.

```json
{
  "numero": "PV-10293",
  "data": "2026-12-05",
  "entrega": "2026-12-08",
  "condicao": "30DD",
  "cliente": {
    "documento": "12.345.678/0001-99",
    "nome": "Mercado Exemplo Ltda",
    "endereco": { "logradouro": "Rua das Flores", "numero": "120", "bairro": "Centro", "cidade": "Belo Horizonte", "uf": "MG", "cep": "30140-071" }
  },
  "itens": [
    { "codigo": "AB-1025", "unidade": "CX", "descricao": "Biscoito 12x200g", "quantidade": 10, "precoUnitario": 25.9 }
  ]
}
```

Campos (* obrigatório). Campo que não estiver aqui é recusado.

| Campo | Regra |
|---|---|
| `numero` * | texto, até 15 |
| `data` * | data do pedido |
| `entrega` | data |
| `horaEntrega` | `HH:MM` |
| `condicao` | o seu código da condição de pagamento, até 20 |
| `tipoFrete` | `"0"` emitente, `"1"` destinatário, `"2"` terceiros, `"9"` sem frete (não informado ou `"9"`: entra como `"0"`) |
| `total` | número, 2 casas (só conferência: o total é recalculado pelos itens) |
| `observacao` | texto, até 2000 |
| `cliente.documento` * | CPF ou CNPJ, com ou sem pontuação |
| `cliente.nome` * | até 50 |
| `cliente.fantasia` | até 50 |
| `cliente.ie` | até 17 |
| `cliente.email` | até 150 |
| `cliente.telefone` / `celular` | até 40 / até 15 |
| `cliente.endereco` | se enviar: `logradouro`* (50), `cidade`* (35), `uf`* (sigla), `numero` (10), `complemento` (60), `bairro` (35), `ibge` (7), `cep` (8 dígitos) |
| `itens` * | 1 a 500 itens |
| `itens[].codigo` * | o seu código do produto, até 30 |
| `itens[].unidade` | a sua unidade (ex.: `CX`, `UN`), até 6. Mande sempre igual para o mesmo produto |
| `itens[].quantidade` * | maior que 0, até 4 casas |
| `itens[].precoUnitario` * | já com desconto, até 5 casas |
| `itens[].precoTabela` | antes do desconto, até 5 casas |
| `itens[].frete` / `outras` | 2 casas |
| `itens[].descricao` / `observacao` | até 50 / 100. Mande a descrição: ajuda a achar o produto do nosso lado |
| `itens[].itemPedido` | número do item no seu pedido, sem repetir |
| `parcelas` | lista de `{ "numero": "1", "vencimento": "2027-01-04", "valor": 150.0 }`. Sem parcelas, valem as da condição de pagamento |

Resposta `201` (novo) ou `200` (substituído):

```json
{ "numero": "PV-10293", "situacao": "RECEBIDO", "recebidoEm": "2026-12-05 14:02:11", "atualizadoEm": "2026-12-05 14:02:11" }
```

## 2. Consultar pedido

`GET /pedidos/{numero}` — `situacao`: `RECEBIDO`, `LANCADO` (traz `lancadoEm`), `FATURADO` ou `CANCELADO`.

```json
{
  "numero": "PV-10293", "situacao": "FATURADO", "faturadoEm": "2026-12-05 16:40:03", "seq": 58, "evento": "pedido.nfe_emitida",
  "fatura": { "data": "2026-12-05", "valor": 259.0 },
  "nfe": { "numero": "17345", "serie": "2", "chave": "3126...", "protocolo": "1312...", "emitidaEm": "2026-12-05 16:52", "valor": 259.0 }
}
```

`nfe` é `null` enquanto a nota não for autorizada (ou se o pedido for faturado sem nota). Nota cancelada: `nfe.cancelada = { "em": "AAAA-MM-DD", "motivo": "..." }`.
Cancelado traz `canceladoEm` e `motivo`.

## 3. Receber o faturamento e a NF-e

São até três avisos por pedido, sempre com o pedido completo (`evento` diz qual foi o último):

| Evento | Quando |
|---|---|
| `pedido.faturado` | o pedido foi faturado (`nfe` ainda `null`) |
| `pedido.nfe_emitida` | a NF-e foi autorizada: `nfe` com chave e protocolo |
| `pedido.nfe_cancelada` | a NF-e foi cancelada: `nfe.cancelada` |

**Consulta:** `GET /faturados?desde=0` devolve `{ "pedidos": [...], "ultimoSeq": 58 }`. Guarde `ultimoSeq` e mande em `desde` na próxima vez (a cada 1 a 5 min).
O mesmo pedido volta a cada evento, com `seq` maior: atualize pelo `numero`.

**Webhook (opcional):** se informar uma URL, recebe um `POST` a cada evento, com o corpo `{ "evento": "pedido.nfe_emitida", "pedido": { ... } }` e o cabeçalho `X-Evento`.
Confira o cabeçalho `X-Assinatura` = HMAC-SHA256 em hex do corpo bruto, usando o segredo `whs_...` entregue com o webhook.
Responda `2xx` em até 10 s; senão reenviamos a cada 30 s, até 10 vezes. Pode chegar repetido: ignore se já tiver o mesmo `numero` com `seq` igual ou maior.

## Erros

Sempre `{ "erro": "..." }`. No `422` vem `detalhes` com cada campo errado, ex.: `"itens[0].quantidade: deve ser maior que 0"`.

| Código | Motivo |
|---|---|
| 400 | JSON inválido |
| 401 | chave ausente, errada ou revogada |
| 404 | pedido não encontrado |
| 409 | pedido já lançado ou faturado: não aceita alteração |
| 413 | corpo maior que 1 MB |
| 415 | faltou `Content-Type: application/json` |
| 422 | fora das regras acima |
| 429 | muitas chaves erradas do mesmo IP: aguarde 5 min |

## curl

```bash
curl -X POST https://SERVIDOR/api/v1/pedidos -H "X-API-Key: lto_..." -H "Content-Type: application/json" -d @pedido.json
curl https://SERVIDOR/api/v1/faturados?desde=0 -H "X-API-Key: lto_..."
```
