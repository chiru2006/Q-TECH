import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

// The Q-Tech database posts { to, subject, html, text, fromName } here with the header X-QTech-Secret.
const fromDatabase = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Q-Tech database: send email',
    parameters: {
      httpMethod: 'POST',
      path: 'qtech-send-email',
      responseMode: 'onReceived',
      options: {
        // Only the Q-Tech database knows this secret; other callers get a 200 and no email is sent.
        onlyRunIf: expr("{{ $json.headers['x-qtech-secret'] === 'CHANGE-ME-TO-A-LONG-RANDOM-SECRET' && !!$json.body.to && !!$json.body.subject }}"),
        noResponseBody: true
      }
    }
  }
});

const sendGmail = node({
  type: 'n8n-nodes-base.gmail',
  version: 2.1,
  config: {
    name: 'Send with Gmail',
    parameters: {
      resource: 'message',
      operation: 'send',
      sendTo: expr('{{ $json.body.to }}'),
      subject: expr('{{ $json.body.subject }}'),
      emailType: 'html',
      message: expr('{{ $json.body.html }}'),
      options: { senderName: expr("{{ $json.body.fromName || 'Q-Tech' }}"), appendAttribution: false }
    },
    credentials: { gmailOAuth2: { id: 'DRgaCn0YFkKdb0s9', name: 'Gmail account' } }
  }
});

export default workflow('qtech-send-email', 'Q-Tech - Send Email')
  .add(fromDatabase)
  .to(sendGmail);
