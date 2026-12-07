# HTTPS com domínio (recomendado): nada para instalar nos coletores

Endereço: `cliente.coletor.portaljc.com.br`, com certificado público (Let's Encrypt), renovado sozinho.

**Uma vez só (no Cloudflare):** My Profile › API Tokens › Create Token › modelo **Edit zone DNS** › Zone Resources: *Specific zone* `portaljc.com.br` › Create. Guarde a chave: ela é pedida na 1ª instalação de cada cliente.

**Em cada cliente:**
1. Fixe o IP do servidor (no Windows ou reserva no roteador).
2. Abra `instalar-https.bat`, aceite a permissão de administrador e escolha **1 - Com domínio**.
3. Digite o nome do cliente (ex.: `minas`) e cole a chave do Cloudflare.
4. Ele cria sozinho o registro `minas.coletor.portaljc.com.br → IP interno` no Cloudflare, pede o certificado e confere.
5. Nos coletores: **sincronize as leituras no endereço antigo**, abra `https://minas.coletor.portaljc.com.br/coletor` e toque em **Instalar**. Apague o atalho antigo.

Rodar de novo (IP mudou): não pergunta nada, só atualiza o DNS.

- Precisa do `caddy.exe` **com o módulo do Cloudflare** nesta pasta. Baixe em
  https://caddyserver.com/api/download?os=windows&arch=amd64&p=github.com/caddy-dns/cloudflare e troque o `caddy.exe`.
- Se o coletor não abrir o endereço novo: o roteador pode bloquear nome público apontando para IP interno (proteção contra "DNS rebinding"). Libere `coletor.portaljc.com.br` nessa proteção. O instalador avisa quando a rede não resolve o nome.
- Quem já usava o HTTPS pelo IP continua funcionando pelo IP até passar para o endereço novo.
- A chave do Cloudflare fica em `dados` (só administradores). Se um servidor for comprometido, apague a chave no Cloudflare e crie outra.
- Problema no certificado: `dados/caddy.log`.

# HTTPS sem domínio (autoridade própria)

Só se não der para usar o domínio: o certificado tem que ser instalado em cada coletor.

1. Fixe o IP do servidor (no Windows ou reserva no roteador). Se mudar, rode o `instalar-https.bat` de novo.
2. Abra `instalar-https.bat`, aceite a permissão de administrador e escolha **2 - Sem domínio**. Se a porta 443 ou 80 estiver ocupada, ele usa outra e mostra.

## Em cada coletor
1. **Sincronize as leituras no endereço antigo.** As não enviadas não passam para o novo.
2. Abra o endereço do certificado e baixe.
3. Configurações > Segurança > Criptografia e credenciais > Instalar certificado > **Certificado CA** (o caminho muda por marca). O Android pode exigir senha de tela.
4. Abra o endereço do sistema. Não pode aparecer aviso de segurança.
5. Entre, toque em **Instalar** e apague o atalho antigo.

Teste em UM coletor antes de fazer os outros.

## Depois que todos estiverem no HTTPS
Desative no Firewall do Windows a regra `Operacoes Lieto 3090`.

## Cuidados
- A pasta `dados` guarda a chave da autoridade: quem a tiver pode se passar por sites nos coletores. Não copie nem envie.
- Backup de `dados` só em local protegido. Sem ela, é preciso reinstalar o certificado em todos os coletores.
- Cada empresa gera a sua própria autoridade.

# API de pedidos para fora (parceiros)

Abra `instalar-api.bat` e aceite a permissão de administrador. Ele pede:
1. **Porta** (padrão 8090). É por ela que os parceiros chamam; nunca a 3090.
2. **IPs públicos dos parceiros**, separados por vírgula. Vazio libera qualquer IP; restringir é bem mais seguro.

Ele cria o serviço `LietoApi` (Caddy) e a regra `Lieto API` no firewall, e confere sozinho: `/api/v1` responde, todo o resto dá 404.
Depois, no **roteador**, redirecione só essa porta para este servidor. O parceiro usa `http://SEU_IP_PUBLICO:PORTA/api/v1`.

- Rodar de novo: troca a porta ou os IPs, ou **remove** (fecha a API para fora).
- É HTTP: a chave viaja sem criptografia. Serve para teste; para produção, use HTTPS com domínio.
- Independente do HTTPS dos coletores: um não mexe no outro.
