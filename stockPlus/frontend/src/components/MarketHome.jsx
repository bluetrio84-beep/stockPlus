import React from 'react';
import { useMarketHome } from './useMarketHome';
import MarketHomeDesktop from './MarketHome_Desktop';
import MarketHomeMobile from './MarketHome_Mobile';

const MarketHome = () => {
    const logic = useMarketHome();
    return (
        <>
            <div className="hidden lg:block h-full overflow-y-auto custom-scrollbar">
                <MarketHomeDesktop logic={logic} />
            </div>
            <div className="lg:hidden h-full overflow-y-auto custom-scrollbar">
                <MarketHomeMobile logic={logic} />
            </div>
        </>
    );
};

export default MarketHome;
