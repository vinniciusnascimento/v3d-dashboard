<div align="center">

<img src="assets/logo-v3d.webp" alt="Logo da V3D" width="110">

# Dashboard V3D

Painel administrativo da V3D, marca de impressão 3D de Maceió.<br>
Reúne produção, vendas e financeiro em um só lugar.

![Node.js](https://img.shields.io/badge/Node.js-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=for-the-badge&logo=express&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-4479A1?style=for-the-badge&logo=mysql&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)

</div>

![Visão geral do painel](docs/telas/visao-geral.png)

> O painel exige login. Os prints usam dados fictícios e os valores foram ocultados.

## Telas

| Pedidos | Ordem de impressão |
|---|---|
| ![Quadro de pedidos](docs/telas/pedidos.png) | ![Fila de impressão](docs/telas/ordem-de-impressao.png) |
| **Produtos** | **Filamentos** |
| ![Catálogo de produtos](docs/telas/produtos.png) | ![Estoque de filamentos](docs/telas/filamentos.png) |

![Financeiro](docs/telas/financeiro.png)

## Funcionalidades

- **Pedidos:** quadro por etapas, com prazo, pagamento e entrega.
- **Ordem de impressão:** fila do que imprimir, com sugestão de ordem por IA (Groq).
- **Filamentos:** estoque por carretel, consumo por pedido e aviso de reposição.
- **Financeiro:** receitas, despesas, lucro, parcelas e exportação em PDF.
- **Orçamentos:** do pedido do cliente ao envio da proposta em PDF; aprovado, vira pedido.
- **Calculadora:** preço da peça a partir de tempo, material, mão de obra e lucro.
- **Produtos e promoções:** catálogo, variações, campanhas e cupons.
- **Editor do site:** controla a página inicial do [site da V3D](https://site-v3d.vercel.app).

## Segurança

- Senhas com hash `scrypt` e sessões guardadas no banco, com validade de 8 horas.
- Cookie `HttpOnly` e `SameSite`, com `Secure` em produção.
- Limite de tentativas de login por IP e por usuário.
- Verificação de origem nas requisições que alteram dados.

## Como rodar

```bash
git clone https://github.com/vinniciusnascimento/v3d-dashboard.git
cd v3d-dashboard
npm install
npm start
```

Crie o arquivo `backend/.env` antes de iniciar:

```env
DB_HOST=
DB_PORT=3306
DB_USER=
DB_PASSWORD=
DB_NAME=
GROQ_API_KEY=   # opcional, só para a IA da ordem de impressão
```

O servidor abre em `http://localhost:5000`. É preciso ter um banco MySQL com as tabelas principais e um usuário cadastrado; o esquema inicial não está no repositório.

## Autor

Feito por [Vinnicius Nascimento](https://www.linkedin.com/in/vinniciusnascimento)
