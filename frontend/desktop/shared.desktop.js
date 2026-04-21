let desktopShared = null;

export function setDesktopShared(value){
  desktopShared = value;
}

export function getDesktopShared(){
  if(!desktopShared){
    throw new Error('Desktop shared context has not been initialized.');
  }
  return desktopShared;
}