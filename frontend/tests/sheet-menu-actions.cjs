async function chooseSheetCommand(page,category,label) {
  await page.getByRole('button',{name:'菜单',exact:true}).click();
  await page.getByRole('menuitem',{name:category,exact:true}).click();
  await page.getByRole('menuitem',{name:label,exact:true}).click();
}

async function filterRows(page,query) {
  await chooseSheetCommand(page,'数据','筛选行');
  const input=page.getByRole('searchbox',{name:'筛选行',exact:true});
  await input.fill(query);
  await input.press('Enter');
}

module.exports={chooseSheetCommand,filterRows};
