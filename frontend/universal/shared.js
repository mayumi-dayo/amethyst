import { getMobileShared } from '/mobile/shared.mobile.js';
import { getDesktopShared } from '/desktop/shared.desktop.js';

export function getUniversalShared(){
	try{
		return getMobileShared();
	}catch(e){}
	try{
		return getDesktopShared();
	}catch(e){}
	throw new Error('Universal shared context has not been initialized.');
}
