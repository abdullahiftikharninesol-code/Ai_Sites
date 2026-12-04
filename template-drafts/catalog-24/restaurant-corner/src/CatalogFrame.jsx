import React,{useEffect} from 'react';
import {useLocation} from 'react-router-dom';
import './catalog-foundation.css';
export function CatalogFrame({children}) {
 const {pathname}=useLocation();
 useEffect(()=>{const main=document.querySelector('main');if(main){main.id='main-content';main.tabIndex=-1;}},[pathname]);
 return <><a className="catalog-skip" href="#main-content">Skip to content</a>{children}<aside className="catalog-demo" aria-label="Template demonstration">Fictional demonstration · Forms work locally; no message, booking or payment is sent.</aside></>;
}
