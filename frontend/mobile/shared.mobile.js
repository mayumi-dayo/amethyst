let mobileShared = null;

export function setMobileShared(value){
  mobileShared = value;
}

export function getMobileShared(){
  if(!mobileShared){
    throw new Error('Mobile shared context has not been initialized.');
  }
  return mobileShared;
}