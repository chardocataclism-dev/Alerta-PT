# ⚔️ Alerta PT

Site para PT do Rubinot: todo mundo entra na mesma "sala" e, se a internet de alguém cair,
**toca uma sirene e uma voz fala o nome de quem caiu** no PC de todos os outros.
Quando a pessoa volta, toca um som de "voltou".

## Como funciona

- Cada jogador abre o site, digita o nome do char e o **código da sala** (o mesmo pra PT toda).
- O navegador de cada um manda um "sinal de vida" a cada 1 segundo.
- Se alguém passar **4 segundos sem mandar sinal**, o servidor avisa a sala toda → sirene.
- **Fechar a aba ou clicar em "Sair" não dispara alarme** (é saída de propósito).
- Se a **sua própria** internet cair, aparece um aviso amarelo pra você (e você não dispara alarme falso nos outros).

## Publicar de graça no Render (uns 10 minutos, uma vez só)

Só uma pessoa da PT precisa fazer isso. Depois é só mandar o link pra galera.

1. Crie uma conta no **GitHub** (github.com) se não tiver.
2. Crie um repositório novo (ex.: `alerta-pt`) e envie todos os arquivos desta pasta
   (botão **"uploading an existing file"** na página do repositório; arraste a pasta inteira,
   incluindo a pasta `public`).
3. Crie uma conta no **Render** (render.com), entrando com o GitHub.
4. No Render: **New → Web Service** → escolha o repositório `alerta-pt`.
5. Preencha:
   - **Runtime:** Node
   - **Build Command:** `echo ok`
   - **Start Command:** `node server.js`
   - **Instance Type:** Free
   - Região: escolha a mais perto (ex.: Ohio ou Virginia, EUA).
6. Clique em **Deploy**. Em 1–2 minutos ele te dá um link tipo
   `https://alerta-pt.onrender.com`. Esse é o site.

> **Atenção ao plano grátis:** se ninguém usar por 15 minutos, o servidor "dorme".
> A primeira pessoa a abrir o link antes da hunt espera uns 30–60 segundos pra ele acordar.
> Durante a hunt ele fica acordado sozinho (os sinais de vida mantêm ele ligado).

## Testar no seu próprio PC (opcional)

Precisa do Node.js instalado (nodejs.org). Na pasta do projeto:

```
node server.js
```

Abra `http://localhost:3000` em duas abas diferentes (uma normal e uma anônima) e entre na mesma sala.

## Usando na hunt

1. Antes de sair, alguém cria um código de sala (ex.: `pt-ferumbras`) e manda o link
   (botão **Copiar link**) no grupo.
2. Cada um abre o link, coloca o nome do char e clica em **Entrar na call**
   (esse clique é o que libera o som no navegador).
3. Clique em **Testar som** e ajuste o volume pra ouvir por cima do Tibia.
4. Deixe a aba aberta. Pode minimizar o navegador.

**Dicas importantes:**
- Use o **Chrome ou Edge no PC**. No celular, o navegador costuma pausar a página quando a tela apaga.
- Cada aba aberta conta como um jogador: deixe só uma aba do site aberta por pessoa.
- O alarme repete até alguém clicar em **Silenciar alarme** ou até a pessoa voltar.

## Streamers apoiados e selo "AO VIVO"

A lista de streamers fica no arquivo **`streamers.json`**. Pra adicionar ou tirar alguém, edite esse
arquivo no GitHub (clique nele → ícone de lápis → edite → "Commit changes"). O Render atualiza sozinho.

Sem configurar nada, a lista aparece com o link de cada canal. Pro **selo AO VIVO** (e a foto de cada
streamer) aparecer, faça isso uma vez:

1. Entre em **dev.twitch.tv/console** com sua conta da Twitch
   (a Twitch exige a **verificação em duas etapas** ativada na conta pra liberar essa página).
2. Clique em **Register Your Application** e preencha:
   - **Name:** `alerta-pt-genesis` (qualquer nome único)
   - **OAuth Redirect URLs:** `http://localhost`
   - **Category:** Website Integration
   - **Client Type:** Confidential
3. Clique em **Create**, depois em **Manage** no app criado.
4. Copie o **Client ID**. Clique em **New Secret** e copie o **Client Secret**.
5. No Render, abra o serviço → **Environment** → **Add Environment Variable** e crie duas:
   - `TWITCH_CLIENT_ID` = o Client ID
   - `TWITCH_CLIENT_SECRET` = o Client Secret
6. Clique em **Save Changes**. O site reinicia e em 1–2 minutos o selo já funciona
   (ele confere quem está ao vivo a cada 1 minuto).

> Não coloque o Client Secret em nenhum arquivo do GitHub — só nas variáveis do Render.

## Trocar a logo

Substitua o arquivo `public/logo.png` por outro PNG com o mesmo nome.

## Ajustes

- **Tempo até considerar que caiu:** variável de ambiente `TIMEOUT_MS` no Render
  (padrão `4000` = 4 segundos). Menor = avisa mais rápido, mas pode dar alarme falso em internet instável.
