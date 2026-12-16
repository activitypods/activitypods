import React from 'react';
import { Link, Button, useTranslate } from 'react-admin';
import SellOutlinedIcon from '@mui/icons-material/SellOutlined';

const RolesButton = (props: any) => {
  const translate = useTranslate();
  return (
    <Link to="/network/roles">
      <Button label={translate('app.page.roles')} {...props}>
        <SellOutlinedIcon />
      </Button>
    </Link>
  );
};

export default RolesButton;
