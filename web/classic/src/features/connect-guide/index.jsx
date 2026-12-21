/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import React, { useContext } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { StatusContext } from '../../context/Status';
import { UserContext } from '../../context/User';
import { getSystemName } from '../../helpers/utils';
import {
  isValidCCSwitchAddress,
  resolveCCSwitchAddresses,
} from '../../helpers/ccSwitch';
import { ConnectGuide } from '../../../../shared/connect-guide';
import { isGuide } from '../../../../shared/connect-guide/catalog';
import { providerFor } from '../../../../shared/connect-guide/config';
import { guideHost } from './host';

export default function ConnectionGuide() {
  const { guide } = useParams();
  const [search] = useSearchParams();
  const [statusState] = useContext(StatusContext);
  const [userState] = useContext(UserContext);
  if (!guide || !isGuide(guide))
    return <Navigate replace to='/console/connect/cc-switch' />;
  const status = statusState?.status;
  const provider = providerFor(
    status?.system_name || getSystemName(),
    resolveCCSwitchAddresses(status, window.location.origin),
    isValidCCSwitchAddress,
  );
  const tool =
    guide === 'magpie' ||
    (guide !== 'cc-switch' && search.get('tool') === 'magpie')
      ? 'magpie'
      : 'cc-switch';
  return (
    <main className='classic-console-page'>
      <div className='classic-console-page-container'>
        <ConnectGuide
          key={userState?.user?.id}
          page={guide}
          tool={tool}
          provider={provider}
          host={guideHost}
        />
      </div>
    </main>
  );
}
