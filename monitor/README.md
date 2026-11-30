# Painel das impressoras (Bambu Lab A1)

Página que fica aberta no PC e mostra todas as A1 juntas: status, andamento, temperaturas,
filamentos do AMS, câmera, avisos e histórico.

Roda **no PC que está na mesma rede (Wi-Fi/roteador) das impressoras**. Ele não vai para a Vercel,
porque precisa falar direto com as A1 pela rede local.

## 1. Preparar cada A1

Na tela da impressora:

1. **Configurações → Rede (WLAN)**: anote o **IP** e o **Código de acesso** (Access Code).
2. **Configurações → Dispositivo**: anote o **número de série** (SN).
3. Ligue **LAN Only Liveview** (transmissão da câmera pela rede local), senão a câmera não aparece.
4. Se o painel mostrar "Código de acesso recusado" ou não conectar mesmo com o IP certo,
   ligue o **LAN Only Mode** e, nas versões novas do firmware, o **Developer Mode**
   (a Bambu passou a bloquear programas de terceiros fora desse modo).

Dica: reserve o IP de cada impressora no roteador (DHCP fixo) para ele não mudar.

## 2. Cadastrar as impressoras

Copie `monitor/impressoras.example.json` para `monitor/impressoras.json` e preencha:

```json
{
  "impressoras": [
    { "nome": "A1 #1", "ip": "192.168.0.101", "serial": "03919D000000001", "codigo": "12345678" }
  ]
}
```

`impressoras.json` fica fora do Git (tem os códigos de acesso).

## 3. Rodar

```
npm install
npm run monitor
```

Abra <http://localhost:5050> e deixe a aba aberta. Clique em **Ativar avisos** uma vez:
o navegador pede permissão para notificações e libera o som.

Sem impressoras por perto, `npm run monitor:demo` mostra o painel com 4 A1 simuladas.

Para abrir o painel em outro aparelho da rede (celular, outro PC), rode com
`MONITOR_HOST=0.0.0.0` e acesse `http://IP-DO-PC:5050`. Por padrão ele só aceita o próprio PC.

## O que ele mostra

- **Status**: imprimindo, pausada, concluída, com erro, parada ou offline.
- **Andamento**: porcentagem, camada atual / total, tempo restante, hora prevista de término e arquivo.
- **Temperaturas**: bico e mesa (atual / alvo).
- **Filamento**: tipo e cor de cada slot do AMS lite (A1–A4) e do carretel externo; o slot em uso fica destacado.
- **Câmera**: imagem de cada impressora, atualizada a cada ~1 s. Clique para ampliar.
  A conexão com a câmera só fica aberta enquanto o painel está aberto.
- **Avisos**: concluída, pausada, erro, cancelada e perda de conexão durante a impressão.
  Aparecem na tela, tocam som e viram notificação do Windows (com os avisos ativados).
- **Histórico**: cada impressão vista desde que o painel começou a rodar, com início, duração,
  filamentos usados e resultado. Fica salvo em `monitor/dados/historico.json`, então sobrevive a
  reiniciar o PC. Se o painel abrir com uma impressão já em andamento, ela entra marcada como
  "já estava imprimindo quando o painel abriu".
