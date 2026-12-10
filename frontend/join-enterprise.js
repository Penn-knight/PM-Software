import {sharedWorkItemPath, enterpriseInvitationToken} from './share-auth.js?v=1';

const form = document.querySelector('#joinEnterpriseForm');
const button = form.querySelector('button');
const status = document.querySelector('#status');
const loginLink = document.querySelector('#joinLoginLink');
const returnPath = sharedWorkItemPath(location.href);
loginLink.href = returnPath;
form.elements.token.value = enterpriseInvitationToken(location.hash);
let submitting = false;

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submitting) return;
  const values = Object.fromEntries(new FormData(form));
  values.token = enterpriseInvitationToken(values.token);
  if (!values.token) {
    status.textContent = '请输入有效的企业邀请码或邀请链接。';
    form.elements.token.focus();
    return;
  }
  submitting = true;
  button.disabled = true;
  status.textContent = '';
  try {
    const response = await fetch('/api/v1/enterprise/register', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(values),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || data.error || '注册失败');
    form.reset();
    form.hidden = true;
    status.textContent = '加入成功，现在可以使用新账号登录。';
    loginLink.textContent = '前往登录';
    if (returnPath !== '/') location.replace(returnPath);
    else loginLink.focus();
  } catch (error) {
    status.textContent = error.message || '注册失败，请稍后重试。';
  } finally {
    submitting = false;
    button.disabled = false;
  }
});
