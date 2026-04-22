const DESKTOP_PROFILE_POPUP_TRANSITION_MS = 300;

let desktopProfilePopupAnimation = null;

function clearDesktopProfilePopupAnimation(){
	if(desktopProfilePopupAnimation){
		try{ desktopProfilePopupAnimation.cancel(); }catch(e){}
		desktopProfilePopupAnimation = null;
	}
}

export async function transitionDesktopProfilePopupIntoView(backdrop, popupWindow){
	clearDesktopProfilePopupAnimation();
	const animations = [];
	if(backdrop?.animate){
		const backdropColor = getComputedStyle(backdrop).backgroundColor || 'rgba(0, 0, 0, 0.55)';
		animations.push(backdrop.animate([
			{ backgroundColor: 'rgba(0, 0, 0, 0)' },
			{ backgroundColor: backdropColor }
		], {
			duration: DESKTOP_PROFILE_POPUP_TRANSITION_MS,
			easing: 'linear',
			fill: 'both'
		}));
	}
	if(popupWindow?.animate){
		animations.push(popupWindow.animate([
			{ transform: 'translate3d(0, 100%, 0)' },
			{ transform: 'translate3d(0, 0, 0)' }
		], {
			duration: DESKTOP_PROFILE_POPUP_TRANSITION_MS,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			fill: 'both'
		}));
	}
	if(!animations.length){
		await new Promise(resolve=> setTimeout(resolve, DESKTOP_PROFILE_POPUP_TRANSITION_MS));
		return;
	}
	desktopProfilePopupAnimation = animations[animations.length - 1];
	try{
		await Promise.all(animations.map(animation=> animation.finished.catch(()=>{})));
	}finally{
		clearDesktopProfilePopupAnimation();
	}
}

export async function transitionDesktopProfilePopupOutOfView(backdrop, popupWindow){
	clearDesktopProfilePopupAnimation();
	const animations = [];
	if(backdrop?.animate){
		const backdropColor = getComputedStyle(backdrop).backgroundColor || 'rgba(0, 0, 0, 0.55)';
		animations.push(backdrop.animate([
			{ backgroundColor: backdropColor },
			{ backgroundColor: 'rgba(0, 0, 0, 0)' }
		], {
			duration: DESKTOP_PROFILE_POPUP_TRANSITION_MS,
			easing: 'linear',
			fill: 'both'
		}));
	}
	if(popupWindow?.animate){
		animations.push(popupWindow.animate([
			{ transform: 'translate3d(0, 0, 0)' },
			{ transform: 'translate3d(0, 100%, 0)' }
		], {
			duration: DESKTOP_PROFILE_POPUP_TRANSITION_MS,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			fill: 'both'
		}));
	}
	if(!animations.length){
		await new Promise(resolve=> setTimeout(resolve, DESKTOP_PROFILE_POPUP_TRANSITION_MS));
		return;
	}
	desktopProfilePopupAnimation = animations[animations.length - 1];
	try{
		await Promise.all(animations.map(animation=> animation.finished.catch(()=>{})));
	}finally{
		clearDesktopProfilePopupAnimation();
	}
}